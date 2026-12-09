import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, createSession, hashPassword } from "@/src/lib/auth";
import { assertNoMongoOperators, registerSchema } from "@/src/lib/validate";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertCsrfAndOrigin(request);
    const raw = await request.json();
    assertNoMongoOperators(raw);
    const parsed = registerSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message || "Invalid input" }, { status: 422 });
    }

    const { users } = await getCollections();
    const existing = await users.findOne({ email: parsed.data.email }, { projection: { _id: 1 } });
    if (existing) {
      return NextResponse.json({ detail: "An account with this email already exists." }, { status: 409 });
    }

    const { hash, salt } = hashPassword(parsed.data.password);
    const now = new Date();
    const res = await users.insertOne({
      name: parsed.data.name,
      email: parsed.data.email,
      password_hash: hash,
      salt,
      created_at: now,
    });

    const response = NextResponse.json(
      { id: res.insertedId.toString(), name: parsed.data.name, email: parsed.data.email },
      { status: 201 }
    );
    await createSession(res.insertedId, response);
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ detail: err.message }, { status: err.status });
    }
    return NextResponse.json({ detail: "Registration failed." }, { status: 400 });
  }
}
