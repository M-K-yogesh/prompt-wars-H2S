import { NextRequest, NextResponse } from "next/server";
import { assertValidTransition } from "@/src/agents/coordinator";
import { createNotification } from "@/src/agents/notification";
import { evaluateVerificationAnswers } from "@/src/agents/verification";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, requireUser } from "@/src/lib/auth";
import { assertNoMongoOperators, parseObjectId, verifyAnswersSchema } from "@/src/lib/validate";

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

    const raw = await request.json();
    assertNoMongoOperators(raw);
    const parsed = verifyAnswersSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ detail: "Invalid answers payload." }, { status: 422 });
    }

    const { matches, items, verifications } = await getCollections();
    const match = await matches.findOne({ _id: matchOid });
    if (!match) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }

    const [lostItem, foundItem] = await Promise.all([
      items.findOne({ _id: match.lost_id }, { projection: { hidden_details: 0 } }),
      items.findOne({ _id: match.found_id }, { projection: { hidden_details: 0 } }),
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

    const ver = await verifications.findOne({ match_id: matchOid });
    if (!ver) {
      return NextResponse.json({ detail: "Verification not started." }, { status: 400 });
    }
    if (ver.result === "locked" || ver.attempts >= 3) {
      return NextResponse.json({ detail: "Maximum verification attempts (3) exceeded." }, { status: 429 });
    }

    const evalRes = await evaluateVerificationAnswers(ver.questions, parsed.data.answers);
    const newAttempts = ver.attempts + 1;
    const newResult = evalRes.verified
      ? "verified"
      : newAttempts >= 3
      ? "locked"
      : "not_verified";

    await verifications.updateOne(
      { _id: ver._id },
      {
        $set: {
          attempts: newAttempts,
          result: newResult,
          confidence: evalRes.confidence,
          updated_at: new Date(),
        },
      }
    );

    let matchStatus = match.status;
    if (evalRes.verified) {
      assertValidTransition(match.status, "VERIFIED");
      matchStatus = "VERIFIED";
      await matches.updateOne({ _id: matchOid }, { $set: { status: "VERIFIED" } });
      await items.updateMany(
        { _id: { $in: [match.lost_id, match.found_id] } },
        { $set: { status: "VERIFIED" } }
      );
      await createNotification(
        lostItem.reporter_id,
        `Ownership verified for "${lostItem.title}". You can now arrange handover.`
      );
      await createNotification(
        foundItem.reporter_id,
        `Owner verified for found "${foundItem.title}". Ready for handover.`
      );
    } else {
      await createNotification(
        lostItem.reporter_id,
        newAttempts >= 3
          ? `Verification locked for "${lostItem.title}" after 3 failed attempts.`
          : `Verification failed for "${lostItem.title}". ${3 - newAttempts} attempt(s) remaining.`
      );
    }

    return NextResponse.json({
      match_id: matchOid.toString(),
      result: newResult,
      confidence: evalRes.confidence,
      attempts: newAttempts,
      remaining_attempts: Math.max(0, 3 - newAttempts),
      match_status: matchStatus,
      message: evalRes.reason,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Verification failed." }, { status: 400 });
  }
}
