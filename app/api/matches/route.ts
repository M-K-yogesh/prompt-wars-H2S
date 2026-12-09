import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";
import { parseObjectId } from "@/src/lib/validate";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const lostIdRaw = request.nextUrl.searchParams.get("lostId") || "";
    const lostOid = parseObjectId(lostIdRaw);
    if (!lostOid) {
      return NextResponse.json({ detail: "Lost item not found." }, { status: 404 });
    }

    const { items, matches } = await getCollections();
    const lostItem = await items.findOne(
      { _id: lostOid, type: "lost", reporter_id: user._id! },
      { projection: { hidden_details: 0 } }
    );
    if (!lostItem) {
      return NextResponse.json({ detail: "Lost item not found." }, { status: 404 });
    }

    const matchDocs = await matches.find({ lost_id: lostOid }).sort({ score: -1 }).toArray();
    const foundIds = matchDocs.map((m) => m.found_id);
    const foundItems =
      foundIds.length > 0
        ? await items
            .find({ _id: { $in: foundIds } }, { projection: { hidden_details: 0 } })
            .toArray()
        : [];
    const foundMap = new Map(foundItems.map((f) => [f._id!.toString(), f]));

    return NextResponse.json(
      matchDocs.map((m) => {
        const f = foundMap.get(m.found_id.toString());
        return {
          id: m._id!.toString(),
          lost_id: m.lost_id.toString(),
          found_id: m.found_id.toString(),
          score: m.score,
          breakdown: m.breakdown,
          status: m.status,
          created_at: m.created_at,
          found_item: f
            ? {
                id: f._id!.toString(),
                title: f.title,
                description: f.description,
                category: f.category,
                location: f.location,
                event_time: f.event_time,
                has_image: Boolean(f.has_image),
                status: f.status,
              }
            : null,
        };
      })
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load matches." }, { status: 400 });
  }
}
