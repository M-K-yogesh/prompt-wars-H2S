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
      return NextResponse.json({ detail: "Image not found." }, { status: 404 });
    }

    const { items, matches, item_images } = await getCollections();
    const item = await items.findOne(
      { _id: oid },
      { projection: { _id: 1, reporter_id: 1, has_image: 1 } }
    );
    if (!item || !item.has_image) {
      return NextResponse.json({ detail: "Image not found." }, { status: 404 });
    }

    if (!item.reporter_id.equals(user._id!)) {
      const userLostIds = await items
        .find({ reporter_id: user._id!, type: "lost" }, { projection: { _id: 1 } })
        .map((d) => d._id!)
        .toArray();
      const activeMatch =
        userLostIds.length > 0
          ? await matches.findOne(
              { found_id: item._id!, lost_id: { $in: userLostIds } },
              { projection: { _id: 1 } }
            )
          : null;
      if (!activeMatch) {
        return NextResponse.json({ detail: "Image not found." }, { status: 404 });
      }
    }

    const imgDoc = await item_images.findOne({ item_id: item._id! });
    if (!imgDoc) {
      return NextResponse.json({ detail: "Image not found." }, { status: 404 });
    }

    const bytes = new Uint8Array(imgDoc.data.buffer);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": imgDoc.mime,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Image unavailable." }, { status: 400 });
  }
}
