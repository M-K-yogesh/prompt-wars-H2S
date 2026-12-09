import { NextRequest } from "next/server";
import { handleItemReport } from "@/src/lib/report-handler";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  return handleItemReport(request, "found");
}
