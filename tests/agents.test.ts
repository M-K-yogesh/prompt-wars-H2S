import { describe, expect, it, vi } from "vitest";
import { ObjectId } from "mongodb";
import { assertValidTransition } from "@/src/agents/coordinator";
import { fallbackExtractAttributes, runIntakeAgent } from "@/src/agents/intake";
import { findMatchesForItem, passesPrefilter, scorePair } from "@/src/agents/matching";
import { fallbackEvaluateAnswers, fallbackGenerateQuestions } from "@/src/agents/verification";
import type { ItemDoc } from "@/src/db/types";

function makeItem(overrides: Partial<ItemDoc> = {}): ItemDoc {
  return {
    _id: new ObjectId(),
    type: "lost",
    title: "Black Sony Headphones",
    description: "Lost black Sony wireless headphones with scratch on earcup",
    category: "electronics",
    attributes: {
      color: "black",
      brand: "Sony",
      material: "plastic",
      marks: ["scratch"],
      summary: "Black Sony headphones",
    },
    location: "Main Library 2nd Floor",
    event_time: new Date("2026-12-01T10:00:00Z"),
    reporter_id: new ObjectId(),
    status: "REPORTED",
    created_at: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

describe("MatchingAgent", () => {
  it("scores strong match high and includes 5-factor breakdown", () => {
    const lost = makeItem();
    const found = makeItem({
      type: "found",
      title: "Black Sony Wireless Headphones",
      description: "Found black Sony wireless headphones at Main Library",
      location: "Main Library",
      event_time: new Date("2026-12-01T11:00:00Z"),
    });
    const matches = findMatchesForItem(lost, [found], 40);
    expect(matches).toHaveLength(1);
    expect(matches[0].score).toBeGreaterThan(75);
    expect(matches[0].breakdown).toHaveLength(5);
  });

  it("filters out weak match below threshold", () => {
    const lost = makeItem();
    const found = makeItem({
      type: "found",
      category: "clothing",
      title: "Red Jacket",
      description: "Found red winter jacket at gym",
      attributes: { color: "red", brand: "Nike", material: "nylon", marks: [], summary: "Red jacket" },
      location: "Sports Complex",
    });
    expect(findMatchesForItem(lost, [found], 40)).toHaveLength(0);
  });

  it("evaluates category factor in isolation", () => {
    const lost = makeItem({ category: "wallet" });
    const same = makeItem({ type: "found", category: "wallet" });
    const diff = makeItem({ type: "found", category: "clothing" });
    expect(scorePair(lost, same).breakdown[0].points).toBe(25);
    expect(scorePair(lost, diff).breakdown[0].points).toBe(0);
  });

  it("evaluates attributes factor in isolation", () => {
    const lost = makeItem({ attributes: { color: "blue", brand: "Apple", material: "metal", marks: ["dent"], summary: "" } });
    const match = makeItem({ type: "found", attributes: { color: "blue", brand: "Apple", material: "metal", marks: ["dent"], summary: "" } });
    const mismatch = makeItem({ type: "found", attributes: { color: "red", brand: "Sony", material: "leather", marks: ["sticker"], summary: "" } });
    expect(scorePair(lost, match).breakdown[1].points).toBe(25);
    expect(scorePair(lost, mismatch).breakdown[1].points).toBe(0);
  });

  it("evaluates text Jaccard similarity", () => {
    const lost = makeItem({ title: "HydroFlask Bottle", description: "Blue insulated stainless water bottle", attributes: { color: "blue", brand: "HydroFlask", material: "steel", marks: [], summary: "" } });
    const sim = makeItem({ type: "found", title: "Blue HydroFlask", description: "Insulated stainless water bottle", attributes: { color: "blue", brand: "HydroFlask", material: "steel", marks: [], summary: "" } });
    const unrel = makeItem({ type: "found", title: "Car Key", description: "Silver Honda fob", attributes: { color: "silver", brand: "Honda", material: "metal", marks: [], summary: "" } });
    expect(scorePair(lost, sim).breakdown[2].points).toBeGreaterThan(10);
    expect(scorePair(lost, unrel).breakdown[2].points).toBe(0);
  });

  it("handles location proximity and time edge cases", () => {
    const base = new Date("2026-12-01T12:00:00Z");
    const lost = makeItem({ location: "Science Hall Room 201", event_time: base });
    const near = makeItem({ type: "found", location: "Science Hall Lobby", event_time: new Date(base.getTime() + 3600000) });
    const tooEarly = makeItem({ type: "found", location: "Science Hall", event_time: new Date(base.getTime() - 24 * 3600000) });
    const tooLate = makeItem({ type: "found", location: "Science Hall", event_time: new Date(base.getTime() + 400 * 3600000) });

    expect(scorePair(lost, near).breakdown[3].points).toBeGreaterThan(7);
    expect(scorePair(lost, near).breakdown[4].points).toBe(15);
    expect(passesPrefilter(lost, tooEarly, 336)).toBe(false);
    expect(passesPrefilter(lost, tooLate, 336)).toBe(false);
  });
});

describe("VerificationAgent", () => {
  it("generates questions from hidden_details without leaking answers", () => {
    const found = makeItem({
      type: "found",
      category: "wallet",
      hidden_details: "ID card: Maya Patel; sticker: gold star; PIN: 4829",
    });
    const qs = fallbackGenerateQuestions(found);
    expect(qs.length).toBeGreaterThanOrEqual(2);
    for (const q of qs) {
      expect(q.text.toLowerCase()).not.toContain(q.expected.toLowerCase());
    }
  });

  it("evaluates pass, fail, and fuzzy answers", () => {
    const found = makeItem({
      type: "found",
      category: "wallet",
      hidden_details: "ID card: Maya Patel; sticker: gold star",
    });
    const qs = fallbackGenerateQuestions(found);
    const pass = fallbackEvaluateAnswers(qs, [
      { question_id: 1, answer: "Maya Patel" },
      { question_id: 2, answer: "gold star" },
    ]);
    expect(pass.verified).toBe(true);

    const fuzzy = fallbackEvaluateAnswers(qs, [
      { question_id: 1, answer: "maya patel card" },
      { question_id: 2, answer: "gold str" },
    ]);
    expect(fuzzy.verified).toBe(true);

    const fail = fallbackEvaluateAnswers(qs, [
      { question_id: 1, answer: "wrong person" },
      { question_id: 2, answer: "blue circle" },
    ]);
    expect(fail.verified).toBe(false);
  });
});

describe("IntakeAgent & CoordinatorAgent", () => {
  it("falls back to keyword extraction when Gemini is unavailable", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await runIntakeAgent({
      title: "Black Apple AirPods",
      description: "Lost black Apple AirPods Pro with scratch on case",
    });
    expect(res.category).toBe("electronics");
    expect(res.attributes.color).toBe("black");
    expect(res.attributes.brand).toBe("Apple");
    expect(res.attributes.analysis_source).toBe("fallback");
    expect(fallbackExtractAttributes("Red Wallet", "Leather wallet").category).toBe("wallet");
  });

  it("enforces valid and invalid state transitions", () => {
    expect(() => assertValidTransition("REPORTED", "MATCHED")).not.toThrow();
    expect(() => assertValidTransition("MATCHED", "VERIFYING")).not.toThrow();
    expect(() => assertValidTransition("VERIFYING", "VERIFIED")).not.toThrow();
    expect(() => assertValidTransition("VERIFIED", "RETURNED")).not.toThrow();
    expect(() => assertValidTransition("REPORTED", "RETURNED")).toThrow();
    expect(() => assertValidTransition("RETURNED", "MATCHED")).toThrow();
  });
});

describe("Additional Agent & Edge Tests", () => {
  it("respects configurable match threshold", () => {
    const lost = makeItem();
    const found = makeItem({ type: "found", location: "Different Building", event_time: new Date("2026-12-05T10:00:00Z") });
    expect(findMatchesForItem(lost, [found], 95)).toHaveLength(0);
    expect(findMatchesForItem(lost, [found], 40)).toHaveLength(1);
  });

  it("reuses cached intake attributes when content hash matches", async () => {
    const first = await runIntakeAgent({ title: "Red Wallet", description: "Lost red leather wallet" });
    const second = await runIntakeAgent({
      title: "Red Wallet",
      description: "Lost red leather wallet",
      cachedHash: first.analysisHash,
      cachedAttributes: first.attributes,
    });
    expect(second.analysisHash).toBe(first.analysisHash);
    expect(second.attributes).toEqual(first.attributes);
  });

  it("rejects wrong numeric PIN in verification fallback", () => {
    const found = makeItem({ type: "found", category: "wallet", hidden_details: "PIN: 4829" });
    const qs = fallbackGenerateQuestions(found);
    const res = fallbackEvaluateAnswers(qs, [{ question_id: 1, answer: "9999" }]);
    expect(res.verified).toBe(false);
  });

  it("returns 0 score when time is outside window", () => {
    const lost = makeItem({ event_time: new Date("2026-12-01T10:00:00Z") });
    const found = makeItem({ type: "found", event_time: new Date("2026-12-30T10:00:00Z") });
    expect(scorePair(lost, found, 336).breakdown[4].points).toBe(0);
  });

  it("handles empty hidden_details gracefully in verification", () => {
    const found = makeItem({ type: "found", hidden_details: "" });
    const qs = fallbackGenerateQuestions(found);
    expect(qs.length).toBeGreaterThanOrEqual(1);
  });
});
