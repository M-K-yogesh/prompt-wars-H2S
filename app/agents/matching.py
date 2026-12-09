"""MatchingAgent: rule-based pre-filtering + weighted 0-100 multi-factor matching."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
import math
import re
from typing import Any

from app.config import get_settings
from app.models import Item, WorkflowStatus

WEIGHTS = {
    "category": 25.0,
    "attributes": 25.0,
    "text": 20.0,
    "location": 15.0,
    "time": 15.0,
}

_STOPWORDS = {
    "a", "an", "the", "and", "or", "with", "in", "on", "at", "near", "by", "for",
    "of", "to", "from", "my", "i", "it", "is", "was", "found", "lost", "item",
}

_LOCATION_NOISE = {"near", "at", "in", "by", "the", "floor", "room", "level", "area", "zone"}
_COORD_RE = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$")


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _tokenize(text: str, extra_stop: set[str] | None = None) -> set[str]:
    stop = _STOPWORDS | (extra_stop or set())
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return {t for t in tokens if len(t) > 1 and t not in stop}


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


@dataclass
class MatchCandidateResult:
    """Result of scoring a (lost, found) pair."""

    lost_id: int
    found_id: int
    score: float
    breakdown: dict[str, Any]


class MatchingAgent:
    """Compares lost and found items with cheap pre-filtering and weighted scoring."""

    def __init__(
        self,
        threshold: float | None = None,
        time_window_hours: int | None = None,
    ) -> None:
        settings = get_settings()
        self.threshold = settings.match_threshold if threshold is None else threshold
        self.time_window_hours = (
            settings.time_window_hours if time_window_hours is None else time_window_hours
        )

    def passes_prefilter(self, lost: Item, found: Item) -> bool:
        """Cheap rule-based pre-filter on status, category, and time window before scoring."""
        if lost.id == found.id:
            return False
        if lost.type != "lost" or found.type != "found":
            return False
        if lost.status == WorkflowStatus.RETURNED.value or found.status == WorkflowStatus.RETURNED.value:
            return False

        # Category compatibility check
        lost_cat = (lost.category or "other").strip().lower()
        found_cat = (found.category or "other").strip().lower()
        if lost_cat != found_cat and "other" not in (lost_cat, found_cat):
            return False

        # Time window check: allow up to 6h clock/estimate slack before lost_time
        lost_dt = _ensure_utc(lost.event_time)
        found_dt = _ensure_utc(found.event_time)
        delta = found_dt - lost_dt
        if delta < timedelta(hours=-6) or delta > timedelta(hours=self.time_window_hours):
            return False

        return True

    @staticmethod
    def score_category(lost: Item, found: Item) -> tuple[float, str]:
        lost_cat = (lost.category or "other").strip().lower()
        found_cat = (found.category or "other").strip().lower()
        if lost_cat == found_cat and lost_cat != "other":
            return 1.0, f"Exact category match ({lost_cat})"
        if lost_cat == found_cat:
            return 0.7, "Both categorized as other"
        if "other" in (lost_cat, found_cat):
            return 0.4, f"Broad category compatibility ({lost_cat} vs {found_cat})"
        return 0.0, f"Category mismatch ({lost_cat} vs {found_cat})"

    @staticmethod
    def score_attributes(lost: Item, found: Item) -> tuple[float, str]:
        l_attr = lost.attributes or {}
        f_attr = found.attributes or {}

        def _norm(val: Any) -> str:
            return str(val or "").strip().lower()

        def _compare_field(a: str, b: str) -> tuple[float, str]:
            if not a or a == "unknown" or not b or b == "unknown":
                return 0.4, "partial"
            a_tokens = _tokenize(a)
            b_tokens = _tokenize(b)
            if a == b or (a_tokens and b_tokens and (a_tokens & b_tokens)):
                return 1.0, "match"
            ratio = SequenceMatcher(None, a, b).ratio()
            if ratio >= 0.8:
                return 0.85, "close"
            return 0.0, "mismatch"

        color_score, color_state = _compare_field(_norm(l_attr.get("color")), _norm(f_attr.get("color")))
        brand_score, brand_state = _compare_field(_norm(l_attr.get("brand")), _norm(f_attr.get("brand")))
        mat_score, mat_state = _compare_field(_norm(l_attr.get("material")), _norm(f_attr.get("material")))

        l_marks = " ".join(str(x) for x in (l_attr.get("distinguishing_marks") or []))
        f_marks = " ".join(str(x) for x in (f_attr.get("distinguishing_marks") or []))
        if not l_marks and not f_marks:
            marks_score = 0.4
        elif not l_marks or not f_marks:
            marks_score = 0.35
        else:
            l_tok = _tokenize(l_marks)
            f_tok = _tokenize(f_marks)
            union = l_tok | f_tok
            marks_score = (len(l_tok & f_tok) / len(union)) if union else SequenceMatcher(None, l_marks.lower(), f_marks.lower()).ratio()

        total = 0.40 * color_score + 0.35 * brand_score + 0.15 * mat_score + 0.10 * marks_score
        reason = f"color={color_state}, brand={brand_state}, material={mat_state}"
        return round(total, 4), reason

    @staticmethod
    def score_text(lost: Item, found: Item) -> tuple[float, str]:
        l_summary = str((lost.attributes or {}).get("summary") or "")
        f_summary = str((found.attributes or {}).get("summary") or "")
        l_text = f"{lost.title} {lost.description} {l_summary}".strip()
        f_text = f"{found.title} {found.description} {f_summary}".strip()

        l_tokens = _tokenize(l_text)
        f_tokens = _tokenize(f_text)
        if not l_tokens or not f_tokens:
            return 0.0, "Insufficient text tokens"

        overlap = l_tokens & f_tokens
        union = l_tokens | f_tokens
        jaccard = len(overlap) / len(union)
        containment = len(overlap) / min(len(l_tokens), len(f_tokens))
        seq = SequenceMatcher(None, f"{lost.title} {lost.description}".lower(), f"{found.title} {found.description}".lower()).ratio()

        combined = min(1.0, 0.45 * jaccard + 0.35 * containment + 0.20 * seq)
        sample = ", ".join(sorted(overlap)[:4]) if overlap else "none"
        return round(combined, 4), f"Shared terms: {sample}"

    @staticmethod
    def score_location(lost: Item, found: Item) -> tuple[float, str]:
        l_loc = (lost.location or "").strip()
        f_loc = (found.location or "").strip()
        if not l_loc or not f_loc:
            return 0.0, "Missing location"

        l_coord = _COORD_RE.match(l_loc)
        f_coord = _COORD_RE.match(f_loc)
        if l_coord and f_coord:
            dist = _haversine_meters(
                float(l_coord.group(1)),
                float(l_coord.group(2)),
                float(f_coord.group(1)),
                float(f_coord.group(2)),
            )
            if dist <= 50:
                return 1.0, f"Within {int(dist)}m"
            if dist <= 250:
                return 0.85, f"Within {int(dist)}m"
            if dist <= 1000:
                return 0.6, f"Within {int(dist)}m"
            if dist <= 5000:
                return 0.25, f"Within {dist / 1000:.1f}km"
            return 0.0, f"Too far ({dist / 1000:.1f}km)"

        if l_loc.lower() == f_loc.lower():
            return 1.0, f"Exact location match ({l_loc})"

        l_tokens = _tokenize(l_loc, _LOCATION_NOISE)
        f_tokens = _tokenize(f_loc, _LOCATION_NOISE)
        if l_tokens and f_tokens:
            overlap = l_tokens & f_tokens
            if overlap:
                containment = len(overlap) / min(len(l_tokens), len(f_tokens))
                jaccard = len(overlap) / len(l_tokens | f_tokens)
                score = min(1.0, 0.65 * containment + 0.35 * jaccard)
                return round(score, 4), f"Location overlap ({', '.join(sorted(overlap))})"

        seq = SequenceMatcher(None, l_loc.lower(), f_loc.lower()).ratio()
        if seq >= 0.75:
            return round(seq, 4), f"Similar location ({l_loc} vs {f_loc})"
        return 0.0, f"Different locations ({l_loc} vs {f_loc})"

    def score_time(self, lost: Item, found: Item) -> tuple[float, str]:
        lost_dt = _ensure_utc(lost.event_time)
        found_dt = _ensure_utc(found.event_time)
        delta_hours = (found_dt - lost_dt).total_seconds() / 3600.0

        if delta_hours < -6.0:
            return 0.0, f"Found {abs(delta_hours):.1f}h before reported loss"
        if delta_hours < 0.0:
            score = max(0.25, 1.0 + delta_hours / 8.0)
            return round(score, 4), f"Within {abs(delta_hours):.1f}h clock slack"
        if delta_hours <= 2.0:
            return 1.0, f"Found {delta_hours:.1f}h after loss"
        if delta_hours <= 24.0:
            score = 1.0 - 0.2 * ((delta_hours - 2.0) / 22.0)
            return round(score, 4), f"Found {delta_hours:.1f}h after loss"
        if delta_hours <= 72.0:
            score = 0.8 - 0.25 * ((delta_hours - 24.0) / 48.0)
            return round(score, 4), f"Found {delta_hours / 24.0:.1f} days after loss"
        if delta_hours <= self.time_window_hours:
            span = max(1.0, float(self.time_window_hours - 72))
            score = 0.55 - 0.45 * ((delta_hours - 72.0) / span)
            return round(max(0.1, score), 4), f"Found {delta_hours / 24.0:.1f} days after loss"
        return 0.0, "Outside configured time window"

    def score_pair(self, lost: Item, found: Item) -> MatchCandidateResult:
        """Compute full weighted score (0-100) and detailed factor breakdown."""
        cat_ratio, cat_reason = self.score_category(lost, found)
        attr_ratio, attr_reason = self.score_attributes(lost, found)
        text_ratio, text_reason = self.score_text(lost, found)
        loc_ratio, loc_reason = self.score_location(lost, found)
        time_ratio, time_reason = self.score_time(lost, found)

        cat_pts = round(cat_ratio * WEIGHTS["category"], 2)
        attr_pts = round(attr_ratio * WEIGHTS["attributes"], 2)
        text_pts = round(text_ratio * WEIGHTS["text"], 2)
        loc_pts = round(loc_ratio * WEIGHTS["location"], 2)
        time_pts = round(time_ratio * WEIGHTS["time"], 2)

        total_score = round(cat_pts + attr_pts + text_pts + loc_pts + time_pts, 2)

        breakdown = {
            "category": {
                "weight": WEIGHTS["category"],
                "factor_score": round(cat_ratio * 100, 1),
                "weighted_points": cat_pts,
                "reason": cat_reason,
            },
            "attributes": {
                "weight": WEIGHTS["attributes"],
                "factor_score": round(attr_ratio * 100, 1),
                "weighted_points": attr_pts,
                "reason": attr_reason,
            },
            "text": {
                "weight": WEIGHTS["text"],
                "factor_score": round(text_ratio * 100, 1),
                "weighted_points": text_pts,
                "reason": text_reason,
            },
            "location": {
                "weight": WEIGHTS["location"],
                "factor_score": round(loc_ratio * 100, 1),
                "weighted_points": loc_pts,
                "reason": loc_reason,
            },
            "time": {
                "weight": WEIGHTS["time"],
                "factor_score": round(time_ratio * 100, 1),
                "weighted_points": time_pts,
                "reason": time_reason,
            },
        }
        return MatchCandidateResult(
            lost_id=lost.id,
            found_id=found.id,
            score=total_score,
            breakdown=breakdown,
        )

    def find_matches_for_item(self, target: Item, candidates: list[Item]) -> list[MatchCandidateResult]:
        """Match a target lost/found item against candidate opposite-type items above threshold."""
        results: list[MatchCandidateResult] = []
        for candidate in candidates:
            if target.type == "lost":
                lost, found = target, candidate
            else:
                lost, found = candidate, target

            if not self.passes_prefilter(lost, found):
                continue

            scored = self.score_pair(lost, found)
            if scored.score >= self.threshold:
                results.append(scored)

        results.sort(key=lambda m: m.score, reverse=True)
        return results
