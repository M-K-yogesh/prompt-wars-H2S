"""VerificationAgent: generates ownership questions from hidden_details and evaluates answers."""

from difflib import SequenceMatcher
import re
from typing import Any

from app.models import Item
from app.services.gemini_client import GeminiClient

_STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "it", "has", "have", "had",
    "with", "in", "on", "at", "of", "to", "and", "or", "my", "there", "inside",
}


def _clean_tokens(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return {t for t in tokens if t not in _STOPWORDS and (len(t) > 1 or t.isdigit())}


def _split_hidden_clauses(hidden_details: str) -> list[str]:
    parts = [p.strip(" .") for p in re.split(r"[;\n,]+", hidden_details) if p.strip(" .")]
    return parts


class VerificationAgent:
    """Generates and evaluates ownership verification questions using hidden found-item details."""

    PASS_CONFIDENCE_THRESHOLD = 0.55

    def __init__(self, gemini_client: GeminiClient | None = None) -> None:
        self.gemini = gemini_client or GeminiClient()

    def fallback_generate_questions(self, found_item: Item) -> list[dict[str, Any]]:
        """Deterministic question generator from hidden_details when Gemini is unavailable."""
        hidden = (found_item.hidden_details or "").strip()
        clauses = _split_hidden_clauses(hidden) if hidden else []
        questions: list[dict[str, Any]] = []

        for idx, clause in enumerate(clauses[:3], start=1):
            if ":" in clause:
                label, expected = clause.split(":", 1)
                label_clean = label.strip().lower()
                expected_clean = expected.strip()
                if label_clean and expected_clean:
                    questions.append(
                        {
                            "id": idx,
                            "question": f"What is the {label_clean} on or inside this {found_item.category or 'item'}?",
                            "expected_answer": expected_clean,
                        }
                    )
                    continue

            lower = clause.lower()
            if any(k in lower for k in ("serial", "pin", "code", "digits", "number", "last 4")):
                prompt = f"What specific number, code, or identifier is on this {found_item.category or 'item'}?"
            elif any(k in lower for k in ("sticker", "decal", "logo", "patch", "charm", "keychain")):
                prompt = f"Describe any sticker, charm, patch, or attachment on this {found_item.category or 'item'}."
            elif any(k in lower for k in ("inside", "pocket", "contents", "card", "cash", "note", "photo")):
                prompt = f"What specific item or content is inside this {found_item.category or 'item'}?"
            elif any(k in lower for k in ("engraved", "engraving", "initials", "name", "monogram", "written")):
                prompt = f"What name, initials, or engraving appears on this {found_item.category or 'item'}?"
            elif any(k in lower for k in ("scratch", "dent", "crack", "tear", "stain", "mark", "lockscreen", "wallpaper")):
                prompt = f"Describe a specific mark, damage, or visual detail on this {found_item.category or 'item'} (detail #{idx})."
            else:
                prompt = f"Provide a private identifying detail about this {found_item.category or 'item'} (check #{idx})."

            questions.append(
                {
                    "id": idx,
                    "question": prompt,
                    "expected_answer": clause,
                }
            )

        # Ensure at least 2 questions exist even if hidden_details had 0-1 clauses
        attrs = found_item.attributes or {}
        if len(questions) < 2 and attrs.get("brand") and str(attrs["brand"]).lower() != "unknown":
            questions.append(
                {
                    "id": len(questions) + 1,
                    "question": f"What brand or manufacturer made this {found_item.category or 'item'}?",
                    "expected_answer": str(attrs["brand"]),
                }
            )
        if len(questions) < 2 and attrs.get("color") and str(attrs["color"]).lower() != "unknown":
            questions.append(
                {
                    "id": len(questions) + 1,
                    "question": f"What is the primary color of this {found_item.category or 'item'}?",
                    "expected_answer": str(attrs["color"]),
                }
            )
        if len(questions) < 2:
            questions.append(
                {
                    "id": len(questions) + 1,
                    "question": "Approximately where did you lose this item?",
                    "expected_answer": found_item.location,
                }
            )

        return questions[:3]

    def generate_questions(self, found_item: Item) -> list[dict[str, Any]]:
        """Generate 2-3 ownership verification questions (with expected_answer stored internally)."""
        hidden = (found_item.hidden_details or "").strip()
        if hidden:
            ai_questions = self.gemini.generate_verification_questions(
                title=found_item.title,
                category=found_item.category,
                hidden_details=hidden,
                attributes=found_item.attributes or {},
            )
            if ai_questions:
                return ai_questions
        return self.fallback_generate_questions(found_item)

    def fallback_evaluate(
        self,
        questions_with_expected: list[dict[str, Any]],
        submitted_answers: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Fuzzy-match evaluation fallback when Gemini is unavailable."""
        if not questions_with_expected:
            return {
                "verified": False,
                "confidence": 0.0,
                "reason": "No verification questions available.",
                "source": "fallback",
            }

        answer_map = {int(a["question_id"]): str(a["answer"]).strip() for a in submitted_answers}
        scores: list[float] = []

        for q in questions_with_expected:
            qid = int(q["id"])
            expected = str(q.get("expected_answer", "")).strip()
            answer = answer_map.get(qid, "").strip()
            if not expected or not answer:
                scores.append(0.0)
                continue

            exp_lower = expected.lower()
            ans_lower = answer.lower()

            if exp_lower == ans_lower:
                scores.append(1.0)
                continue
            if (len(exp_lower) >= 3 and exp_lower in ans_lower) or (
                len(ans_lower) >= 3 and ans_lower in exp_lower
            ):
                scores.append(0.95)
                continue

            exp_tokens = _clean_tokens(expected)
            ans_tokens = _clean_tokens(answer)
            token_recall = (len(exp_tokens & ans_tokens) / len(exp_tokens)) if exp_tokens else 0.0
            seq_ratio = SequenceMatcher(None, exp_lower, ans_lower).ratio()

            # Check numeric tokens strictly so wrong PINs/digits do not pass via fuzzy text
            exp_nums = set(re.findall(r"\d+", exp_lower))
            ans_nums = set(re.findall(r"\d+", ans_lower))
            if exp_nums and not (exp_nums & ans_nums):
                scores.append(min(0.25, seq_ratio * 0.3))
                continue

            scores.append(round(max(token_recall, seq_ratio), 3))

        confidence = round(sum(scores) / len(scores), 3) if scores else 0.0
        verified = confidence >= self.PASS_CONFIDENCE_THRESHOLD
        reason = (
            "Answers matched the item's hidden details."
            if verified
            else "Submitted answers did not sufficiently match the item's hidden details."
        )
        return {
            "verified": verified,
            "confidence": confidence,
            "reason": reason,
            "source": "fallback",
        }

    def evaluate_answers(
        self,
        questions_with_expected: list[dict[str, Any]],
        submitted_answers: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Evaluate claimant answers using Gemini with fuzzy-match fallback."""
        ai_eval = self.gemini.evaluate_verification_answers(
            questions_with_expected=questions_with_expected,
            submitted_answers=submitted_answers,
        )
        if ai_eval is not None:
            return {**ai_eval, "source": "gemini"}
        return self.fallback_evaluate(questions_with_expected, submitted_answers)
