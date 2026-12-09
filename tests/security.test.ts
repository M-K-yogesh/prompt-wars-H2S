import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { assertCsrfAndOrigin, hashPassword, verifyPassword } from "@/src/lib/auth";
import { detectImageMime, MAX_IMAGE_BYTES } from "@/src/lib/image";
import { assertNoMongoOperators, loginSchema, registerSchema } from "@/src/lib/validate";

describe("Auth & Validation Security", () => {
  it("hashes passwords with scrypt and unique per-user salts", () => {
    const a = hashPassword("StrongPass123!");
    const b = hashPassword("StrongPass123!");
    expect(a.hash).not.toBe("StrongPass123!");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(verifyPassword("StrongPass123!", a.hash, a.salt)).toBe(true);
    expect(verifyPassword("WrongPass123!", a.hash, a.salt)).toBe(false);
  });

  it("validates register/login schemas (weak password, invalid email)", () => {
    expect(registerSchema.safeParse({ name: "Alice", email: "alice@campus.edu", password: "StrongPassword123" }).success).toBe(true);
    expect(registerSchema.safeParse({ name: "Alice", email: "bad-email", password: "StrongPassword123" }).success).toBe(false);
    expect(registerSchema.safeParse({ name: "Alice", email: "alice@campus.edu", password: "short" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "alice@campus.edu", password: "x" }).success).toBe(true);
  });

  it("rejects NoSQL operator injection payloads", () => {
    expect(() => assertNoMongoOperators({ email: { $gt: "" } })).toThrow();
    expect(() => assertNoMongoOperators({ "user.role": "admin" })).toThrow();
    expect(() => assertNoMongoOperators({ email: "user@campus.edu" })).not.toThrow();
  });

  it("requires X-Requested-With: FindIt on state-changing requests", () => {
    const badReq = new NextRequest("http://localhost:3000/api/lost", { method: "POST" });
    expect(() => assertCsrfAndOrigin(badReq)).toThrow();

    const goodReq = new NextRequest("http://localhost:3000/api/lost", {
      method: "POST",
      headers: { "X-Requested-With": "FindIt" },
    });
    expect(() => assertCsrfAndOrigin(goodReq)).not.toThrow();
  });

  it("validates image magic bytes and rejects invalid/oversize inputs", () => {
    expect(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    expect(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("image/png");
    expect(detectImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(detectImageMime(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(MAX_IMAGE_BYTES).toBe(2 * 1024 * 1024);
  });
});
