import type { ItemDoc, ScoreBreakdownItem } from "@/src/db/types";
import { env } from "@/src/lib/env";

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "with", "in", "on", "at", "near", "by", "for",
  "of", "to", "from", "my", "i", "it", "is", "was", "found", "lost", "item",
]);

const LOC_NOISE = new Set(["near", "at", "in", "by", "the", "floor", "room", "level", "area", "zone"]);

function tokenize(text: string, extraStop: Set<string> = new Set()): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  return new Set(matches.filter((t) => t.length > 1 && !STOPWORDS.has(t) && !extraStop.has(t)));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function passesPrefilter(lost: ItemDoc, found: ItemDoc, timeWindowHours = env.timeWindowHours): boolean {
  if (lost._id && found._id && lost._id.equals(found._id)) return false;
  if (lost.type !== "lost" || found.type !== "found") return false;
  if (lost.status === "RETURNED" || found.status === "RETURNED") return false;

  const lCat = (lost.category || "other").toLowerCase();
  const fCat = (found.category || "other").toLowerCase();
  if (lCat !== fCat && lCat !== "other" && fCat !== "other") return false;

  const deltaHours = (found.event_time.getTime() - lost.event_time.getTime()) / 3600000;
  if (deltaHours < -6 || deltaHours > timeWindowHours) return false;
  return true;
}

export function scorePair(
  lost: ItemDoc,
  found: ItemDoc,
  timeWindowHours = env.timeWindowHours
): { score: number; breakdown: ScoreBreakdownItem[] } {
  // 1. Category (25)
  const lCat = (lost.category || "other").toLowerCase();
  const fCat = (found.category || "other").toLowerCase();
  let catRatio = 0;
  let catReason = `Mismatch (${lCat} vs ${fCat})`;
  if (lCat === fCat && lCat !== "other") {
    catRatio = 1;
    catReason = `Exact category (${lCat})`;
  } else if (lCat === fCat) {
    catRatio = 0.7;
    catReason = "Both other";
  } else if (lCat === "other" || fCat === "other") {
    catRatio = 0.4;
    catReason = "Broad category match";
  }

  // 2. Attributes (25)
  const cmpField = (a?: string, b?: string): number => {
    const na = (a || "").trim().toLowerCase();
    const nb = (b || "").trim().toLowerCase();
    if (!na || na === "unknown" || !nb || nb === "unknown") return 0.4;
    if (na === nb) return 1;
    return jaccard(tokenize(na), tokenize(nb)) > 0 ? 1 : 0;
  };
  const colorScore = cmpField(lost.attributes?.color, found.attributes?.color);
  const brandScore = cmpField(lost.attributes?.brand, found.attributes?.brand);
  const matScore = cmpField(lost.attributes?.material, found.attributes?.material);
  const lMarks = tokenize((lost.attributes?.marks || []).join(" "));
  const fMarks = tokenize((found.attributes?.marks || []).join(" "));
  const marksScore = lMarks.size === 0 && fMarks.size === 0 ? 0.4 : jaccard(lMarks, fMarks);
  const attrRatio = 0.4 * colorScore + 0.35 * brandScore + 0.15 * matScore + 0.1 * marksScore;

  // 3. Text similarity (20) — token Jaccard
  const lTokens = tokenize(`${lost.title} ${lost.description} ${lost.attributes?.summary || ""}`);
  const fTokens = tokenize(`${found.title} ${found.description} ${found.attributes?.summary || ""}`);
  const textRatio = jaccard(lTokens, fTokens);

  // 4. Location proximity (15)
  const lLoc = (lost.location || "").trim().toLowerCase();
  const fLoc = (found.location || "").trim().toLowerCase();
  let locRatio = 0;
  if (lLoc && fLoc) {
    if (lLoc === fLoc) {
      locRatio = 1;
    } else {
      const lt = tokenize(lLoc, LOC_NOISE);
      const ft = tokenize(fLoc, LOC_NOISE);
      let inter = 0;
      for (const t of lt) if (ft.has(t)) inter++;
      if (inter > 0) {
        const contain = inter / Math.min(lt.size, ft.size);
        locRatio = Math.min(1, 0.65 * contain + 0.35 * jaccard(lt, ft));
      }
    }
  }

  // 5. Time proximity (15)
  const deltaHours = (found.event_time.getTime() - lost.event_time.getTime()) / 3600000;
  let timeRatio = 0;
  if (deltaHours >= -6 && deltaHours < 0) {
    timeRatio = Math.max(0.25, 1 + deltaHours / 8);
  } else if (deltaHours >= 0 && deltaHours <= 2) {
    timeRatio = 1;
  } else if (deltaHours > 2 && deltaHours <= 24) {
    timeRatio = 1 - 0.2 * ((deltaHours - 2) / 22);
  } else if (deltaHours > 24 && deltaHours <= 72) {
    timeRatio = 0.8 - 0.25 * ((deltaHours - 24) / 48);
  } else if (deltaHours > 72 && deltaHours <= timeWindowHours) {
    const span = Math.max(1, timeWindowHours - 72);
    timeRatio = Math.max(0.1, 0.55 - 0.45 * ((deltaHours - 72) / span));
  }

  const breakdown: ScoreBreakdownItem[] = [
    { factor: "category", points: Number((catRatio * 25).toFixed(2)), max: 25, reason: catReason },
    { factor: "attributes", points: Number((attrRatio * 25).toFixed(2)), max: 25, reason: "Color/brand/material" },
    { factor: "text", points: Number((textRatio * 20).toFixed(2)), max: 20, reason: "Description token Jaccard" },
    { factor: "location", points: Number((locRatio * 15).toFixed(2)), max: 15, reason: `${lost.location} vs ${found.location}` },
    { factor: "time", points: Number((timeRatio * 15).toFixed(2)), max: 15, reason: `${deltaHours.toFixed(1)}h delta` },
  ];

  const score = Number(breakdown.reduce((acc, b) => acc + b.points, 0).toFixed(2));
  return { score, breakdown };
}

export function findMatchesForItem(
  target: ItemDoc,
  candidates: ItemDoc[],
  threshold = env.matchThreshold
): Array<{ lost: ItemDoc; found: ItemDoc; score: number; breakdown: ScoreBreakdownItem[] }> {
  const results: Array<{ lost: ItemDoc; found: ItemDoc; score: number; breakdown: ScoreBreakdownItem[] }> = [];
  for (const cand of candidates) {
    const [lost, found] = target.type === "lost" ? [target, cand] : [cand, target];
    if (!passesPrefilter(lost, found)) continue;
    const { score, breakdown } = scorePair(lost, found);
    if (score >= threshold) {
      results.push({ lost, found, score, breakdown });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}
