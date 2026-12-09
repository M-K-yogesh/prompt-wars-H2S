import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const { items, matches, notifications } = await getCollections();

    const userItems = await items
      .find({ reporter_id: user._id! }, { projection: { hidden_details: 0 } })
      .sort({ created_at: -1 })
      .toArray();

    const itemIds = userItems.map((i) => i._id!);
    const userMatches =
      itemIds.length > 0
        ? await matches
            .find({ $or: [{ lost_id: { $in: itemIds } }, { found_id: { $in: itemIds } }] })
            .toArray()
        : [];

    const recentNotes = await notifications
      .find({ user_id: user._id! })
      .sort({ created_at: -1 })
      .limit(10)
      .toArray();

    const unreadCount = await notifications.countDocuments({ user_id: user._id!, read: false });

    return NextResponse.json({
      user: { id: user._id!.toString(), name: user.name, email: user.email },
      kpis: {
        active_reports: userItems.filter((i) => i.status !== "RETURNED").length,
        matches_found: userMatches.length,
        ready_for_handover: userMatches.filter((m) => m.status === "VERIFIED").length,
        items_reunited: userItems.filter((i) => i.status === "RETURNED").length,
      },
      reports: userItems.map((i) => ({
        id: i._id!.toString(),
        type: i.type,
        title: i.title,
        description: i.description,
        category: i.category,
        has_image: Boolean(i.has_image),
        location: i.location,
        event_time: i.event_time,
        status: i.status,
        created_at: i.created_at,
      })),
      notifications: recentNotes.map((n) => ({
        id: n._id!.toString(),
        message: n.message,
        read: n.read,
        created_at: n.created_at,
      })),
      unread_count: unreadCount,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load dashboard." }, { status: 400 });
  }
}
