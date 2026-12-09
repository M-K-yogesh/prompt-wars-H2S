import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCollections } from "@/src/db/client";
import { assertCsrfAndOrigin, AuthError, createSession, hashPassword } from "@/src/lib/auth";
import { env } from "@/src/lib/env";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertCsrfAndOrigin(request);
    if (!env.demoLoginEnabled) {
      return NextResponse.json({ detail: "Demo login is disabled." }, { status: 403 });
    }

    const demoEmail = "demo@campus.edu";
    const { users } = await getCollections();
    let user = await users.findOne(
      { email: demoEmail },
      { projection: { _id: 1, name: 1, email: 1 } }
    );

    if (!user) {
      const { hash, salt } = hashPassword(crypto.randomBytes(16).toString("hex"));
      const now = new Date();
      const res = await users.insertOne({
        name: "Demo Student",
        email: demoEmail,
        password_hash: hash,
        salt,
        created_at: now,
      });
      user = { _id: res.insertedId, name: "Demo Student", email: demoEmail, password_hash: "", salt: "", created_at: now };
    }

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
    return NextResponse.json({ detail: "Demo login failed." }, { status: 400 });
  }
}
