"""Thin wrapper around the official google-genai SDK with safe fallback behavior."""

import json
import logging
from typing import Any

from app.config import get_settings

logger = logging.getLogger(__name__)


def _parse_json_response(raw_text: str | None) -> Any | None:
    """Safely parse JSON from a Gemini response string."""
    if not raw_text:
        return None
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return None


class GeminiClient:
    """Wrapper for Google Gemini multimodal & text calls."""

    def _get_client(self):
        settings = get_settings()
        if not settings.gemini_api_key:
            return None, settings.gemini_model
        try:
            from google import genai
        except ImportError:
            logger.warning("google-genai SDK is not installed; using fallback mode.")
            return None, settings.gemini_model
        return genai.Client(api_key=settings.gemini_api_key), settings.gemini_model

    def is_available(self) -> bool:
        settings = get_settings()
        return bool(settings.gemini_api_key)

    def extract_item_attributes(
        self,
        title: str,
        description: str,
        image_bytes: bytes | None = None,
        mime_type: str | None = None,
    ) -> dict[str, Any] | None:
        """Use Gemini multimodal vision+text to extract structured item attributes."""
        client, model_name = self._get_client()
        if client is None:
            return None

        prompt = (
            "You are an intake assistant for a Lost & Found system. "
            "Analyze the item title, description, and optional image. "
            "Return ONLY a JSON object with these exact keys:\n"
            '- "category": one of ["electronics", "wallet", "keys", "bag", "clothing", "accessories", "documents", "bottle", "other"]\n'
            '- "color": primary color(s) as lowercase string or "unknown"\n'
            '- "brand": brand name if visible/mentioned, else "unknown"\n'
            '- "material": primary material if visible/mentioned, else "unknown"\n'
            '- "distinguishing_marks": list of short strings describing scratches, stickers, engravings, tags, etc.\n'
            '- "summary": concise 1-sentence neutral summary of the item.\n\n'
            f"Title: {title}\n"
            f"Description: {description}"
        )

        try:
            from google.genai import types

            contents: list[Any] = [prompt]
            if image_bytes and mime_type:
                contents.append(types.Part.from_bytes(data=image_bytes, mime_type=mime_type))

            response = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.1,
                ),
            )
            parsed = _parse_json_response(getattr(response, "text", None))
            return parsed if isinstance(parsed, dict) else None
        except Exception as exc:
            logger.warning("Gemini intake extraction failed, falling back: %s", exc)
            return None

    def generate_verification_questions(
        self,
        title: str,
        category: str,
        hidden_details: str,
        attributes: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]] | None:
        """Generate 2-3 ownership verification questions from found item's hidden_details."""
        client, model_name = self._get_client()
        if client is None or not hidden_details.strip():
            return None

        prompt = (
            "You are an ownership verification agent for a Lost & Found platform. "
            "Given the found item's HIDDEN DETAILS (known only to the finder), generate 2 to 3 "
            "specific, unambiguous questions that only the real owner can answer. "
            "Do NOT reveal the answer inside the question.\n"
            "Return ONLY a JSON array of objects, each with keys:\n"
            '- "id": integer starting at 1\n'
            '- "question": the question text\n'
            '- "expected_answer": concise factual expected answer from hidden_details\n\n'
            f"Item Title: {title}\n"
            f"Category: {category}\n"
            f"Known Public Attributes: {json.dumps(attributes or {})}\n"
            f"Hidden Details: {hidden_details}"
        )

        try:
            from google.genai import types

            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.2,
                ),
            )
            parsed = _parse_json_response(getattr(response, "text", None))
            if isinstance(parsed, list) and parsed:
                cleaned: list[dict[str, Any]] = []
                for idx, entry in enumerate(parsed[:3], start=1):
                    if isinstance(entry, dict) and entry.get("question") and entry.get("expected_answer"):
                        cleaned.append(
                            {
                                "id": idx,
                                "question": str(entry["question"]).strip(),
                                "expected_answer": str(entry["expected_answer"]).strip(),
                            }
                        )
                return cleaned or None
            return None
        except Exception as exc:
            logger.warning("Gemini verification question generation failed, falling back: %s", exc)
            return None

    def evaluate_verification_answers(
        self,
        questions_with_expected: list[dict[str, Any]],
        submitted_answers: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        """Evaluate claimant answers against hidden expected answers using Gemini."""
        client, model_name = self._get_client()
        if client is None:
            return None

        answer_map = {int(a["question_id"]): str(a["answer"]) for a in submitted_answers}
        qa_pairs = [
            {
                "id": q["id"],
                "question": q["question"],
                "expected_answer": q.get("expected_answer", ""),
                "claimant_answer": answer_map.get(int(q["id"]), ""),
            }
            for q in questions_with_expected
        ]

        prompt = (
            "You are evaluating ownership verification answers for a Lost & Found claim. "
            "Compare each claimant_answer against the expected_answer semantically "
            "(accept synonyms, minor spelling differences, and equivalent phrasing). "
            "Return ONLY a JSON object with keys:\n"
            '- "verified": boolean (true if claimant demonstrates genuine ownership across questions)\n'
            '- "confidence": number between 0.0 and 1.0\n'
            '- "reason": brief 1-sentence explanation without leaking expected_answer\n\n'
            f"QA Pairs: {json.dumps(qa_pairs)}"
        )

        try:
            from google.genai import types

            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
            parsed = _parse_json_response(getattr(response, "text", None))
            if isinstance(parsed, dict) and "verified" in parsed and "confidence" in parsed:
                confidence = max(0.0, min(1.0, float(parsed["confidence"])))
                return {
                    "verified": bool(parsed["verified"]),
                    "confidence": round(confidence, 3),
                    "reason": str(parsed.get("reason", "Evaluated via AI verification.")).strip(),
                }
            return None
        except Exception as exc:
            logger.warning("Gemini answer evaluation failed, falling back: %s", exc)
            return None
