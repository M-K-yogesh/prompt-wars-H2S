"""IntakeAgent: extracts structured item metadata via Gemini vision+text with keyword fallback."""

import hashlib
import re
from typing import Any

from app.services.gemini_client import GeminiClient

CANONICAL_CATEGORIES = (
    "electronics",
    "wallet",
    "keys",
    "bag",
    "clothing",
    "accessories",
    "documents",
    "bottle",
    "other",
)

_CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "electronics": (
        "phone", "iphone", "samsung", "pixel", "laptop", "macbook", "ipad", "tablet",
        "earbuds", "airpods", "headphones", "charger", "powerbank", "camera", "kindle",
        "watch", "smartwatch", "usb", "drive", "mouse", "keyboard",
    ),
    "wallet": ("wallet", "purse", "cardholder", "billfold", "clutch", "pouch"),
    "keys": ("key", "keys", "keychain", "fob", "lanyard", "car key", "room key"),
    "bag": ("backpack", "bag", "tote", "duffel", "satchel", "luggage", "suitcase", "briefcase"),
    "clothing": ("jacket", "hoodie", "coat", "sweater", "shirt", "scarf", "hat", "cap", "gloves", "shoe"),
    "accessories": ("glasses", "sunglasses", "ring", "necklace", "bracelet", "umbrella", "earring"),
    "documents": ("id", "passport", "license", "badge", "card", "notebook", "folder", "book", "textbook"),
    "bottle": ("bottle", "flask", "hydroflask", "tumbler", "mug", "thermos", "stanley"),
}

_COLOR_KEYWORDS = (
    "black", "white", "silver", "gray", "grey", "blue", "navy", "red", "crimson",
    "green", "olive", "yellow", "gold", "orange", "pink", "purple", "brown", "tan", "beige",
)

_BRAND_KEYWORDS = (
    "apple", "samsung", "google", "sony", "bose", "jbl", "dell", "hp", "lenovo", "asus",
    "nike", "adidas", "puma", "north face", "patagonia", "jansport", "herschel", "fjallraven",
    "hydro flask", "hydroflask", "yeti", "stanley", "coach", "fossil", "ray-ban", "rayban",
    "casio", "seiko", "garmin", "fitbit", "anker", "logitech", "nintendo",
)

_MATERIAL_KEYWORDS = (
    "leather", "metal", "aluminum", "aluminium", "steel", "stainless", "plastic",
    "silicone", "fabric", "canvas", "cotton", "denim", "nylon", "polyester", "glass",
    "wood", "rubber", "suede",
)

_MARK_PATTERNS = (
    re.compile(r"\b(?:with|has)\s+(?:a\s+)?([^.,;]{3,50}?(?:sticker|scratch|dent|crack|engraving|engraved|initials|monogram|tag|patch|keychain|charm|scuff)[^.,;]{0,30})", re.IGNORECASE),
    re.compile(r"\b([^.,;]{0,30}?(?:sticker|scratched|engraved|cracked|initials|monogram|dented|chipped)[^.,;]{0,30})", re.IGNORECASE),
)


def normalize_category(raw_category: str | None, fallback_text: str = "") -> str:
    """Map raw category or free text into a canonical FindIt category."""
    if raw_category:
        lower = raw_category.strip().lower()
        if lower in CANONICAL_CATEGORIES:
            return lower
        for cat, words in _CATEGORY_KEYWORDS.items():
            if cat in lower or any(w in lower for w in words):
                return cat

    text_lower = fallback_text.lower()
    for cat, words in _CATEGORY_KEYWORDS.items():
        if any(re.search(rf"\b{re.escape(w)}\b", text_lower) for w in words):
            return cat
    return "other"


class IntakeAgent:
    """Extracts structured JSON attributes from an item image + text description."""

    def __init__(self, gemini_client: GeminiClient | None = None) -> None:
        self.gemini = gemini_client or GeminiClient()

    @staticmethod
    def compute_analysis_hash(
        title: str,
        description: str,
        category_hint: str | None = None,
        image_bytes: bytes | None = None,
    ) -> str:
        """Compute deterministic content hash to avoid re-analyzing unchanged items."""
        h = hashlib.sha256()
        h.update(title.strip().lower().encode("utf-8"))
        h.update(b"\x00")
        h.update(description.strip().lower().encode("utf-8"))
        h.update(b"\x00")
        h.update((category_hint or "").strip().lower().encode("utf-8"))
        h.update(b"\x00")
        if image_bytes:
            h.update(hashlib.sha256(image_bytes).digest())
        return h.hexdigest()

    def fallback_extract(
        self,
        title: str,
        description: str,
        category_hint: str | None = None,
    ) -> dict[str, Any]:
        """Deterministic keyword-based attribute extraction when Gemini is unavailable."""
        combined = f"{title} {description}".strip()
        lower = combined.lower()

        category = normalize_category(category_hint, combined)

        colors = [c for c in _COLOR_KEYWORDS if re.search(rf"\b{re.escape(c)}\b", lower)]
        color = ", ".join(dict.fromkeys("gray" if c == "grey" else c for c in colors)) or "unknown"

        brands = [b for b in _BRAND_KEYWORDS if re.search(rf"\b{re.escape(b)}\b", lower)]
        brand = brands[0].title() if brands else "unknown"

        materials = [m for m in _MATERIAL_KEYWORDS if re.search(rf"\b{re.escape(m)}\b", lower)]
        material = materials[0] if materials else "unknown"

        marks: list[str] = []
        for pattern in _MARK_PATTERNS:
            for m in pattern.findall(combined):
                cleaned = m.strip(" .,-")
                if cleaned and cleaned not in marks:
                    marks.append(cleaned)

        summary = description.strip()
        if len(summary) > 160:
            summary = summary[:157].rstrip() + "..."

        return {
            "category": category,
            "color": color,
            "brand": brand,
            "material": material,
            "distinguishing_marks": marks[:5],
            "summary": f"{title.strip()}: {summary}" if title.strip() else summary,
            "analysis_source": "fallback",
        }

    def analyze(
        self,
        title: str,
        description: str,
        category_hint: str | None = None,
        image_bytes: bytes | None = None,
        mime_type: str | None = None,
        cached_hash: str | None = None,
        cached_attributes: dict[str, Any] | None = None,
    ) -> tuple[str, dict[str, Any], str]:
        """Extract structured attributes and return (category, attributes, analysis_hash).

        Reuses cached attributes if the content hash matches.
        """
        content_hash = self.compute_analysis_hash(title, description, category_hint, image_bytes)
        if cached_hash and cached_hash == content_hash and cached_attributes:
            cached_cat = normalize_category(
                category_hint or cached_attributes.get("category"),
                f"{title} {description}",
            )
            return cached_cat, cached_attributes, content_hash

        ai_result = self.gemini.extract_item_attributes(
            title=title,
            description=description,
            image_bytes=image_bytes,
            mime_type=mime_type,
        )

        if isinstance(ai_result, dict):
            fallback = self.fallback_extract(title, description, category_hint)
            category = normalize_category(
                category_hint or ai_result.get("category"),
                f"{title} {description}",
            )
            raw_marks = ai_result.get("distinguishing_marks")
            if isinstance(raw_marks, list):
                marks = [str(x).strip() for x in raw_marks if str(x).strip()][:5]
            elif isinstance(raw_marks, str) and raw_marks.strip():
                marks = [raw_marks.strip()]
            else:
                marks = fallback["distinguishing_marks"]

            attributes = {
                "category": category,
                "color": str(ai_result.get("color") or fallback["color"]).strip().lower(),
                "brand": str(ai_result.get("brand") or fallback["brand"]).strip(),
                "material": str(ai_result.get("material") or fallback["material"]).strip().lower(),
                "distinguishing_marks": marks,
                "summary": str(ai_result.get("summary") or fallback["summary"]).strip(),
                "analysis_source": "gemini",
            }
            return category, attributes, content_hash

        fallback = self.fallback_extract(title, description, category_hint)
        return fallback["category"], fallback, content_hash
