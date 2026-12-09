import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import {
  assertCsrfAndOrigin,
  AuthError,
  checkLoginRateLimit,
  clearFailedLogins,
  createSession,
  recordFailedLogin,
  verifyPassword,
} from "@/src/lib/auth";
import { assertNoMongoOperators, loginSchema } from "@/src/lib/validate";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertCsrfAndOrigin(request);
    const raw = await request.json();
    assertNoMongoOperators(raw);
    const parsed = loginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ detail: "Invalid email or password" }, { status: 401 });
    }

    const retryAfter = await checkLoginRateLimit(parsed.data.email, request);
    if (retryAfter !== null) {
      return NextResponse.json(
        { detail: "Too many failed login attempts. Please try again later." },
        { status: 429, headers: { "Retry-After": String(retryAfter) } }
      );
    }

    const { users } = await getCollections();
    const user = await users.findOne(
      { email: parsed.data.email },
      { projection: { _id: 1, name: 1, email: 1, password_hash: 1, salt: 1 } }
    );

    if (!user || !verifyPassword(parsed.data.password, user.password_hash, user.salt)) {
      await recordFailedLogin(parsed.data.email, request);
      return NextResponse.json({ detail: "Invalid email or password" }, { status: 401 });
    }

    await clearFailedLogins(parsed.data.email, request);
    const response = NextResponse.json({
      id: user._id!.toString(),
      name: user.name,
      email: user.email,
    });
    await createSession(user._id!, response);
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Invalid email or password" }, { status: 401 });
  }
}
