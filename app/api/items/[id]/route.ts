import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";
import { parseObjectId } from "@/src/lib/validate";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser(request);
    const { id } = await context.params;
    const oid = parseObjectId(id);
    if (!oid) {
      return NextResponse.json({ detail: "Item not found." }, { status: 404 });
    }

    const { items } = await getCollections();
    const item = await items.findOne(
      { _id: oid, reporter_id: user._id! },
      { projection: { hidden_details: 0 } }
    );
    if (!item) {
      return NextResponse.json({ detail: "Item not found." }, { status: 404 });
    }

    return NextResponse.json({
      id: item._id!.toString(),
      type: item.type,
      title: item.title,
      description: item.description,
      category: item.category,
      attributes: item.attributes,
      has_image: Boolean(item.has_image),
      location: item.location,
      event_time: item.event_time,
      status: item.status,
      created_at: item.created_at,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load item." }, { status: 400 });
  }
}
