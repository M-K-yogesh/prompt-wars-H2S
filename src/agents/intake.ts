import crypto from "node:crypto";
import type { ItemAttributes } from "@/src/db/types";
import { generateGeminiJson } from "@/src/lib/gemini";

export const CANONICAL_CATEGORIES = [
  "electronics",
  "wallet",
  "keys",
  "bag",
  "clothing",
  "accessories",
  "documents",
  "bottle",
  "other",
] as const;

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  electronics: ["phone", "iphone", "samsung", "laptop", "macbook", "ipad", "earbuds", "airpods", "headphones", "charger", "watch", "smartwatch", "camera", "kindle"],
  wallet: ["wallet", "purse", "cardholder", "billfold", "clutch", "pouch"],
  keys: ["key", "keys", "keychain", "fob", "lanyard"],
  bag: ["backpack", "bag", "tote", "duffel", "satchel", "luggage", "briefcase"],
  clothing: ["jacket", "hoodie", "coat", "sweater", "shirt", "scarf", "hat", "cap", "gloves"],
  accessories: ["glasses", "sunglasses", "ring", "necklace", "bracelet", "umbrella"],
  documents: ["id", "passport", "license", "badge", "card", "notebook", "book", "textbook"],
  bottle: ["bottle", "flask", "hydroflask", "tumbler", "mug", "thermos", "stanley"],
};

const COLORS = ["black", "white", "silver", "gray", "grey", "blue", "navy", "red", "green", "yellow", "gold", "orange", "pink", "purple", "brown", "tan"];
const BRANDS = ["apple", "samsung", "google", "sony", "bose", "jbl", "dell", "hp", "lenovo", "nike", "adidas", "herschel", "hydroflask", "stanley", "yeti", "fossil", "coach", "anker"];
const MATERIALS = ["leather", "metal", "aluminum", "steel", "stainless", "plastic", "silicone", "fabric", "canvas", "nylon", "glass", "wood"];

export function normalizeCategory(raw?: string, fallbackText = ""): string {
  if (raw) {
    const lower = raw.trim().toLowerCase();
    if ((CANONICAL_CATEGORIES as readonly string[]).includes(lower)) return lower;
    for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS)) {
      if (lower.includes(cat) || words.some((w) => lower.includes(w))) return cat;
    }
  }
  const textLower = fallbackText.toLowerCase();
  for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS)) {
    if (words.some((w) => new RegExp(`\\b${w}\\b`, "i").test(textLower))) return cat;
  }
  return "other";
}

export function computeAnalysisHash(
  title: string,
  description: string,
  categoryHint?: string,
  imageBuffer?: Buffer | null
): string {
  const h = crypto.createHash("sha256");
  h.update(title.trim().toLowerCase());
  h.update("\0");
  h.update(description.trim().toLowerCase());
  h.update("\0");
  h.update((categoryHint || "").trim().toLowerCase());
  h.update("\0");
  if (imageBuffer) {
    h.update(crypto.createHash("sha256").update(imageBuffer).digest());
  }
  return h.digest("hex");
}

export function fallbackExtractAttributes(
  title: string,
  description: string,
  categoryHint?: string
): { category: string; attributes: ItemAttributes } {
  const combined = `${title} ${description}`.trim();
  const lower = combined.toLowerCase();
  const category = normalizeCategory(categoryHint, combined);

  const foundColors = COLORS.filter((c) => new RegExp(`\\b${c}\\b`, "i").test(lower)).map((c) =>
    c === "grey" ? "gray" : c
  );
  const color = Array.from(new Set(foundColors)).join(", ") || "unknown";
  const foundBrand = BRANDS.find((b) => new RegExp(`\\b${b}\\b`, "i").test(lower));
  const brand = foundBrand ? foundBrand.charAt(0).toUpperCase() + foundBrand.slice(1) : "unknown";
  const material = MATERIALS.find((m) => new RegExp(`\\b${m}\\b`, "i").test(lower)) || "unknown";

  const marks: string[] = [];
  const markMatches = combined.match(/\b[^.,;]{0,25}(?:sticker|scratch|engraved|initials|dent|crack|charm|tag)[^.,;]{0,25}/gi);
  if (markMatches) {
    for (const m of markMatches.slice(0, 4)) {
      const cleaned = m.trim();
      if (cleaned && !marks.includes(cleaned)) marks.push(cleaned);
    }
  }

  const summary =
    description.length > 140 ? `${title}: ${description.slice(0, 137)}...` : `${title}: ${description}`;

  return {
    category,
    attributes: {
      color,
      brand,
      material,
      marks,
      summary,
      analysis_source: "fallback",
    },
  };
}

export async function runIntakeAgent(params: {
  title: string;
  description: string;
  categoryHint?: string;
  image?: { buffer: Buffer; mime: string } | null;
  cachedHash?: string;
  cachedAttributes?: ItemAttributes;
}): Promise<{ category: string; attributes: ItemAttributes; analysisHash: string }> {
  const analysisHash = computeAnalysisHash(
    params.title,
    params.description,
    params.categoryHint,
    params.image?.buffer
  );

  if (params.cachedHash && params.cachedHash === analysisHash && params.cachedAttributes) {
    return {
      category: normalizeCategory(params.categoryHint, `${params.title} ${params.description}`),
      attributes: params.cachedAttributes,
      analysisHash,
    };
  }

  const prompt = `You are an intake assistant for a Lost & Found system. Return ONLY JSON with keys:
- "category": one of ["electronics","wallet","keys","bag","clothing","accessories","documents","bottle","other"]
- "color": lowercase string or "unknown"
- "brand": string or "unknown"
- "material": lowercase string or "unknown"
- "marks": array of short strings for stickers/scratches/engravings
- "summary": 1-sentence neutral summary
Title: ${params.title}
Description: ${params.description}`;

  const ai = await generateGeminiJson<{
    category?: string;
    color?: string;
    brand?: string;
    material?: string;
    marks?: string[];
    summary?: string;
  }>(prompt, params.image);

  const fb = fallbackExtractAttributes(params.title, params.description, params.categoryHint);
  if (ai) {
    const category = normalizeCategory(params.categoryHint || ai.category, `${params.title} ${params.description}`);
    return {
      category,
      attributes: {
        color: String(ai.color || fb.attributes.color).trim().toLowerCase(),
        brand: String(ai.brand || fb.attributes.brand).trim(),
        material: String(ai.material || fb.attributes.material).trim().toLowerCase(),
        marks: Array.isArray(ai.marks) ? ai.marks.map(String).slice(0, 5) : fb.attributes.marks,
        summary: String(ai.summary || fb.attributes.summary).trim(),
        analysis_source: "gemini",
      },
      analysisHash,
    };
  }

  return { category: fb.category, attributes: fb.attributes, analysisHash };
}
