import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const typeParam = request.nextUrl.searchParams.get("type");
    const filter: Record<string, unknown> = {};
    if (typeParam === "lost" || typeParam === "found") {
      filter.type = typeParam;
    }

    const { items } = await getCollections();
    const rows = await items
      .find(filter, {
        projection: {
          _id: 1,
          type: 1,
          title: 1,
          description: 1,
          location: 1,
          category: 1,
          status: 1,
          event_time: 1,
          created_at: 1,
        },
      })
      .sort({ created_at: -1 })
      .limit(30)
      .toArray();

    return NextResponse.json(
      rows.map((r) => ({
        id: r._id!.toString(),
        type: r.type,
        title: r.title,
        description: r.description,
        location: r.location,
        category: r.category,
        status: r.status,
        event_time: r.event_time,
        created_at: r.created_at,
      }))
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load feed." }, { status: 400 });
  }
}
