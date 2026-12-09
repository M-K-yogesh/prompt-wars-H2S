import { Binary } from "mongodb";
import { NextRequest, NextResponse } from "next/server";
import { findMatchesForItem } from "@/src/agents/matching";
import { runIntakeAgent } from "@/src/agents/intake";
import { createNotification } from "@/src/agents/notification";
import { getCollections } from "@/src/db/client";
import type { ItemDoc, ItemType, WorkflowStatus } from "@/src/db/types";
import { assertCsrfAndOrigin, AuthError, requireUser } from "@/src/lib/auth";
import { validateUploadedImage } from "@/src/lib/image";
import { assertNoMongoOperators, itemFormSchema } from "@/src/lib/validate";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function handleItemReport(request: NextRequest, itemType: ItemType) {
  try {
    assertCsrfAndOrigin(request);
    const user = await requireUser(request);

    const formData = await request.formData();
    const rawBody = {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      category: formData.get("category") ? String(formData.get("category")) : undefined,
      location: String(formData.get("location") ?? ""),
      event_time: String(formData.get("event_time") ?? ""),
      hidden_details: formData.get("hidden_details") ? String(formData.get("hidden_details")) : undefined,
    };
    assertNoMongoOperators(rawBody);
    const parsed = itemFormSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message || "Invalid input" }, { status: 422 });
    }

    const fileEntry = formData.get("image");
    const file = fileEntry instanceof File ? fileEntry : null;
    const validatedImage = await validateUploadedImage(file);

    const intake = await runIntakeAgent({
      title: parsed.data.title,
      description: parsed.data.description,
      categoryHint: parsed.data.category,
      image: validatedImage,
    });

    const now = new Date();
    const doc: ItemDoc = {
      type: itemType,
      title: parsed.data.title,
      description: parsed.data.description,
      category: intake.category,
      attributes: intake.attributes,
      ...(itemType === "found" && parsed.data.hidden_details
        ? { hidden_details: parsed.data.hidden_details }
        : {}),
      has_image: Boolean(validatedImage),
      location: parsed.data.location,
      event_time: parsed.data.event_time,
      reporter_id: user._id!,
      status: "REPORTED",
      analysis_hash: intake.analysisHash,
      created_at: now,
    };

    const { items, item_images, matches, notifications } = await getCollections();
    const insertRes = await items.insertOne(doc);
    doc._id = insertRes.insertedId;

    if (validatedImage) {
      await item_images.insertOne({
        item_id: doc._id,
        mime: validatedImage.mime,
        data: new Binary(validatedImage.buffer),
      });
    }

    // Synchronous matching wrapped so a matching failure never loses the report
    const createdMatches: Array<{ id: string; score: number; status: WorkflowStatus }> = [];
    try {
      const oppositeType: ItemType = itemType === "lost" ? "found" : "lost";
      const candidates = await items
        .find(
          { type: oppositeType, status: { $ne: "RETURNED" } },
          { projection: { hidden_details: 0 } }
        )
        .toArray();

      const foundMatches = findMatchesForItem(doc, candidates);
      for (const m of foundMatches) {
        const matchRes = await matches.insertOne({
          lost_id: m.lost._id!,
          found_id: m.found._id!,
          score: m.score,
          breakdown: m.breakdown,
          status: "MATCHED",
          created_at: new Date(),
        });

        await items.updateMany(
          { _id: { $in: [m.lost._id!, m.found._id!] }, status: "REPORTED" },
          { $set: { status: "MATCHED" } }
        );
        doc.status = "MATCHED";

        await createNotification(
          m.lost.reporter_id,
          `Potential match found (${m.score.toFixed(1)}%) for your lost "${m.lost.title}".`
        );
        await createNotification(
          m.found.reporter_id,
          `Your found "${m.found.title}" matched a lost report (${m.score.toFixed(1)}%).`
        );
        void notifications;
        createdMatches.push({
          id: matchRes.insertedId.toString(),
          score: m.score,
          status: "MATCHED",
        });
      }
    } catch {
      // Non-fatal: report is already safely persisted
    }

    return NextResponse.json(
      {
        item: {
          id: doc._id.toString(),
          type: doc.type,
          title: doc.title,
          description: doc.description,
          category: doc.category,
          attributes: doc.attributes,
          has_image: Boolean(doc.has_image),
          location: doc.location,
          event_time: doc.event_time,
          status: doc.status,
          created_at: doc.created_at,
        },
        matches: createdMatches,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    const msg = err instanceof Error ? err.message : "Failed to submit report.";
    const status = msg.includes("2 MB") ? 413 : 400;
    return NextResponse.json({ detail: msg }, { status });
  }
}
