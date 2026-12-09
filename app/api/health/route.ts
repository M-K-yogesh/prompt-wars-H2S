import { NextResponse } from "next/server";
import { getDb } from "@/src/db/client";
import { env } from "@/src/lib/env";

export const runtime = "nodejs";

export async function GET() {
  let dbStatus = "ok";
  if (!env.mongodbUri) {
    dbStatus = "unconfigured";
  } else {
    try {
      const db = await getDb();
      await db.command({ ping: 1 });
    } catch {
      dbStatus = "error";
    }
  }

  return NextResponse.json({
    status: "ok",
    app: "FindIt",
    database: dbStatus,
    ai_mode: env.geminiApiKey ? "gemini" : "fallback",
    gemini_model: env.geminiModel,
  });
}
