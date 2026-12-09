import { ObjectId } from "mongodb";
import { z } from "zod";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function assertNoMongoOperators(value: unknown): void {
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      value.forEach(assertNoMongoOperators);
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith("$") || k.includes(".")) {
        throw new Error("Invalid operator in input.");
      }
      assertNoMongoOperators(v);
    }
  }
}

export function parseObjectId(raw: string): ObjectId | null {
  if (!raw || !ObjectId.isValid(raw)) return null;
  return new ObjectId(raw);
}

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60, "Name max 60 chars"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => EMAIL_RE.test(v), "Invalid email format"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => EMAIL_RE.test(v), "Invalid email format"),
  password: z.string().min(1).max(128),
});

export const itemFormSchema = z.object({
  title: z.string().trim().min(2).max(150),
  description: z.string().trim().min(5).max(2000),
  category: z.string().trim().max(60).optional(),
  location: z.string().trim().min(2).max(200),
  event_time: z.coerce.date(),
  hidden_details: z.string().trim().max(1000).optional(),
});

export const verifyAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        question_id: z.number().int().min(1),
        answer: z.string().trim().min(1).max(500),
      })
    )
    .min(1)
    .max(5),
});
