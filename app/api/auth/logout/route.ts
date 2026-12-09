import { NextRequest, NextResponse } from "next/server";
import { assertCsrfAndOrigin, AuthError, clearSession } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertCsrfAndOrigin(request);
    const response = NextResponse.json({ message: "Logged out." });
    await clearSession(request, response);
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Logout failed." }, { status: 400 });
  }
}
