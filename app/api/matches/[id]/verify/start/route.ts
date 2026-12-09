import { NextRequest, NextResponse } from "next/server";
import { assertValidTransition } from "@/src/agents/coordinator";
import { generateVerificationQuestions } from "@/src/agents/verification";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, requireUser } from "@/src/lib/auth";
import { parseObjectId } from "@/src/lib/validate";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertCsrfAndOrigin(request);
    const user = await requireUser(request);
    const { id } = await context.params;
    const matchOid = parseObjectId(id);
    if (!matchOid) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }

    const { matches, items, verifications } = await getCollections();
    const match = await matches.findOne({ _id: matchOid });
    if (!match) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }

    const [lostItem, foundItem] = await Promise.all([
      items.findOne({ _id: match.lost_id }, { projection: { hidden_details: 0 } }),
      items.findOne({ _id: match.found_id }),
    ]);
    if (!lostItem || !foundItem || !lostItem.reporter_id.equals(user._id!)) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }
    if (foundItem.reporter_id.equals(user._id!)) {
      return NextResponse.json(
        { detail: "You cannot verify ownership of an item you reported as found." },
        { status: 403 }
      );
    }
    if (match.status === "RETURNED") {
      return NextResponse.json({ detail: "Item already returned." }, { status: 400 });
    }

    let ver = await verifications.findOne({ match_id: matchOid });
    if (ver && (ver.result === "locked" || ver.attempts >= 3)) {
      return NextResponse.json({ detail: "Maximum verification attempts (3) reached." }, { status: 429 });
    }

    if (!ver) {
      const questions = await generateVerificationQuestions(foundItem);
      const doc = {
        match_id: matchOid,
        claimant_id: user._id!,
        questions,
        attempts: 0,
        result: "pending" as const,
        confidence: 0,
        updated_at: new Date(),
      };
      const ins = await verifications.insertOne(doc);
      ver = { ...doc, _id: ins.insertedId };
    }

    if (match.status !== "VERIFIED") {
      assertValidTransition(match.status, "VERIFYING");
      await matches.updateOne({ _id: matchOid }, { $set: { status: "VERIFYING" } });
      await items.updateMany(
        { _id: { $in: [match.lost_id, match.found_id] }, status: { $in: ["REPORTED", "MATCHED"] } },
        { $set: { status: "VERIFYING" } }
      );
    }

    return NextResponse.json({
      match_id: matchOid.toString(),
      status: match.status === "VERIFIED" ? "VERIFIED" : "VERIFYING",
      attempts: ver.attempts,
      max_attempts: 3,
      questions: ver.questions.map((q) => ({ id: q.id, text: q.text })),
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to start verification." }, { status: 400 });
  }
}
