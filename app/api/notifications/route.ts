import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const { notifications } = await getCollections();
    const rows = await notifications
      .find({ user_id: user._id! })
      .sort({ created_at: -1 })
      .limit(50)
      .toArray();

    return NextResponse.json(
      rows.map((n) => ({
        id: n._id!.toString(),
        message: n.message,
        read: n.read,
        created_at: n.created_at,
      }))
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load notifications." }, { status: 400 });
  }
}
