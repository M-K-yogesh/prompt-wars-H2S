import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getCollections } from "@/src/db/client";
import type { UserDoc } from "@/src/db/types";
import { env } from "./env";

export const SESSION_COOKIE_NAME = "findit_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_MAX_FAILS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return { hash: derived, salt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(expectedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function createSession(userId: ObjectId, response: NextResponse): Promise<void> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  const { sessions } = await getCollections();
  await sessions.insertOne({
    token_hash: tokenHash,
    user_id: userId,
    expires_at: expiresAt,
    created_at: now,
  });

  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.isProduction,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearSession(request: NextRequest, response: NextResponse): Promise<void> {
  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    const { sessions } = await getCollections();
    await sessions.deleteOne({ token_hash: hashToken(rawToken) });
  }
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: env.isProduction,
    path: "/",
    maxAge: 0,
  });
}

const GUEST_USER_ID = new ObjectId("000000000000000000000001");

export async function requireUser(request: NextRequest): Promise<UserDoc> {
  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    return {
      _id: GUEST_USER_ID,
      name: "Guest User",
      email: "guest@campus.edu",
      password_hash: "",
      salt: "",
      created_at: new Date(),
    };
  }

  const { sessions, users } = await getCollections();
  const sess = await sessions.findOne({ token_hash: hashToken(rawToken) });
  if (!sess || sess.expires_at <= new Date()) {
    return {
      _id: GUEST_USER_ID,
      name: "Guest User",
      email: "guest@campus.edu",
      password_hash: "",
      salt: "",
      created_at: new Date(),
    };
  }

  const user = await users.findOne(
    { _id: sess.user_id },
    { projection: { _id: 1, name: 1, email: 1, created_at: 1 } }
  );
  if (!user) {
    return {
      _id: GUEST_USER_ID,
      name: "Guest User",
      email: "guest@campus.edu",
      password_hash: "",
      salt: "",
      created_at: new Date(),
    };
  }
  return user;
}

export function assertCsrfAndOrigin(request: NextRequest): void {
  if (!["POST", "PUT", "DELETE", "PATCH"].includes(request.method)) return;
  if (request.headers.get("x-requested-with") !== "FindIt") {
    throw new AuthError("Missing or invalid X-Requested-With header.", 403);
  }
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        throw new AuthError("Cross-origin request rejected.", 403);
      }
    } catch {
      throw new AuthError("Invalid Origin header.", 403);
    }
  }
}

export function getRateLimitKey(email: string, request: NextRequest): string {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  return `login:${email.toLowerCase()}|${ip}`;
}

export async function checkLoginRateLimit(email: string, request: NextRequest): Promise<number | null> {
  const { rate_limits } = await getCollections();
  const key = getRateLimitKey(email, request);
  const doc = await rate_limits.findOne({ key });
  if (doc && doc.expires_at > new Date() && doc.count >= RATE_LIMIT_MAX_FAILS) {
    return Math.max(1, Math.ceil((doc.expires_at.getTime() - Date.now()) / 1000));
  }
  return null;
}

export async function recordFailedLogin(email: string, request: NextRequest): Promise<void> {
  const { rate_limits } = await getCollections();
  const key = getRateLimitKey(email, request);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RATE_LIMIT_WINDOW_MS);
  const existing = await rate_limits.findOne({ key });
  if (!existing || existing.expires_at <= now) {
    await rate_limits.updateOne(
      { key },
      { $set: { key, count: 1, expires_at: expiresAt } },
      { upsert: true }
    );
  } else {
    await rate_limits.updateOne({ key }, { $inc: { count: 1 } });
  }
}

export async function clearFailedLogins(email: string, request: NextRequest): Promise<void> {
  const { rate_limits } = await getCollections();
  await rate_limits.deleteOne({ key: getRateLimitKey(email, request) });
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}
