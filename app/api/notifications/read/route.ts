import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, requireUser } from "@/src/lib/auth";
import { assertNoMongoOperators, parseObjectId } from "@/src/lib/validate";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertCsrfAndOrigin(request);
    const user = await requireUser(request);
    const raw = await request.json();
    assertNoMongoOperators(raw);

    const id = parseObjectId(String((raw as { id?: string })?.id || ""));
    if (!id) {
      return NextResponse.json({ detail: "Notification not found." }, { status: 404 });
    }

    const { notifications } = await getCollections();
    const res = await notifications.updateOne(
      { _id: id, user_id: user._id! },
      { $set: { read: true } }
    );
    if (res.matchedCount === 0) {
      return NextResponse.json({ detail: "Notification not found." }, { status: 404 });
    }
    return NextResponse.json({ id: id.toString(), read: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to update notification." }, { status: 400 });
  }
}
