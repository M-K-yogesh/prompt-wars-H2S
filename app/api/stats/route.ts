import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { AuthError, requireUser } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const { items, matches } = await getCollections();

    const [reunitedCount, activeCount, allMatches, returnedItems] = await Promise.all([
      items.countDocuments({ status: "RETURNED" }),
      items.countDocuments({ status: { $ne: "RETURNED" } }),
      matches.find({}, { projection: { score: 1 } }).toArray(),
      items
        .find({ status: "RETURNED" }, { projection: { created_at: 1, event_time: 1 } })
        .toArray(),
    ]);

    const avgMatchConfidence =
      allMatches.length > 0
        ? Number((allMatches.reduce((a, m) => a + m.score, 0) / allMatches.length).toFixed(1))
        : 0;

    const durations = returnedItems
      .map((i) => Math.max(0, (i.created_at.getTime() - i.event_time.getTime()) / 3600000))
      .sort((a, b) => a - b);
    const medianRecoveryHours =
      durations.length > 0 ? Number(durations[Math.floor(durations.length / 2)].toFixed(1)) : 0;

    return NextResponse.json({
      items_reunited: reunitedCount,
      active_reports: activeCount,
      total_matches: allMatches.length,
      avg_match_confidence: avgMatchConfidence,
      median_recovery_hours: medianRecoveryHours,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Failed to load stats." }, { status: 400 });
  }
}
