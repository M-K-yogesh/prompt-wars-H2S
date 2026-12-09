import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireUser } from "@/src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    return NextResponse.json({
      id: user._id!.toString(),
      name: user.name,
      email: user.email,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Not authenticated." }, { status: 401 });
  }
}
