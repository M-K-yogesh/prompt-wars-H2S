import { NextRequest, NextResponse } from "next/server";
import { assertValidTransition } from "@/src/agents/coordinator";
import { createNotification } from "@/src/agents/notification";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, requireUser } from "@/src/lib/auth";
import { parseObjectId } from "@/src/lib/validate";

export const runtime = "nodejs";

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

    const { matches, items } = await getCollections();
    const match = await matches.findOne({ _id: matchOid });
    if (!match) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }

    const [lostItem, foundItem] = await Promise.all([
      items.findOne({ _id: match.lost_id }, { projection: { hidden_details: 0 } }),
      items.findOne({ _id: match.found_id }, { projection: { hidden_details: 0 } }),
    ]);
    if (
      !lostItem ||
      !foundItem ||
      (!lostItem.reporter_id.equals(user._id!) && !foundItem.reporter_id.equals(user._id!))
    ) {
      return NextResponse.json({ detail: "Match not found." }, { status: 404 });
    }

    if (match.status !== "VERIFIED") {
      return NextResponse.json(
        { detail: "Ownership must be VERIFIED before arranging handover." },
        { status: 400 }
      );
    }

    assertValidTransition(match.status, "RETURNED");
    await matches.updateOne({ _id: matchOid }, { $set: { status: "RETURNED" } });
    await items.updateMany(
      { _id: { $in: [match.lost_id, match.found_id] } },
      { $set: { status: "RETURNED" } }
    );

    const pickupInstructions =
      "Meet at the Campus Lost & Found Desk (Student Union Room 102) with a valid campus ID to complete pickup.";

    await createNotification(
      lostItem.reporter_id,
      `Handover arranged for "${lostItem.title}". ${pickupInstructions}`
    );
    await createNotification(
      foundItem.reporter_id,
      `Handover arranged for found "${foundItem.title}". Item marked RETURNED.`
    );

    return NextResponse.json({
      match_id: matchOid.toString(),
      match_status: "RETURNED",
      message: "Handover confirmed! Both reports have been marked RETURNED.",
      pickup_instructions: pickupInstructions,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Handover failed." }, { status: 400 });
  }
}
