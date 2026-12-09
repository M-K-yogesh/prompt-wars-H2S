"""CoordinatorAgent: orchestrates intake -> match -> verify -> notify -> handover."""

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.agents.intake import IntakeAgent
from app.agents.matching import MatchingAgent
from app.agents.notification import NotificationAgent
from app.agents.verification import VerificationAgent
from app.config import get_settings
from app.models import (
    Item,
    ItemType,
    Match,
    Verification,
    VerificationResult,
    WorkflowStatus,
)

# Explicit workflow order so statuses never regress accidentally
_STATUS_RANK = {
    WorkflowStatus.REPORTED.value: 0,
    WorkflowStatus.MATCHED.value: 1,
    WorkflowStatus.VERIFYING.value: 2,
    WorkflowStatus.VERIFIED.value: 3,
    WorkflowStatus.RETURNED.value: 4,
}


def _advance_status(current: str, target: WorkflowStatus) -> str:
    """Advance workflow status along the state machine without regressing."""
    if _STATUS_RANK.get(target.value, 0) >= _STATUS_RANK.get(current, 0):
        return target.value
    return current


class CoordinatorAgent:
    """Orchestrates the end-to-end Lost & Found agent workflow."""

    def __init__(
        self,
        intake_agent: IntakeAgent | None = None,
        matching_agent: MatchingAgent | None = None,
        verification_agent: VerificationAgent | None = None,
        notification_agent: NotificationAgent | None = None,
    ) -> None:
        self.intake = intake_agent or IntakeAgent()
        self.matching = matching_agent or MatchingAgent()
        self.verification = verification_agent or VerificationAgent()
        self.notifications = notification_agent or NotificationAgent()

    def process_report(
        self,
        db: Session,
        item_type: ItemType,
        title: str,
        description: str,
        category_hint: str | None,
        location: str,
        event_time,
        reporter_name: str,
        reporter_contact: str,
        hidden_details: str | None = None,
        image_path: str | None = None,
        image_bytes: bytes | None = None,
        mime_type: str | None = None,
    ) -> tuple[Item, list[Match]]:
        """Run IntakeAgent -> persist Item -> run MatchingAgent -> notify on matches."""
        category, attributes, analysis_hash = self.intake.analyze(
            title=title,
            description=description,
            category_hint=category_hint,
            image_bytes=image_bytes,
            mime_type=mime_type,
        )

        item = Item(
            type=item_type.value,
            title=title,
            description=description,
            category=category,
            attributes=attributes,
            hidden_details=hidden_details if item_type == ItemType.FOUND else None,
            image_path=image_path,
            location=location,
            event_time=event_time,
            reporter_name=reporter_name,
            reporter_contact=reporter_contact,
            status=WorkflowStatus.REPORTED.value,
            analysis_hash=analysis_hash,
        )
        db.add(item)
        db.flush()  # Assign item.id before matching

        opposite_type = ItemType.FOUND.value if item_type == ItemType.LOST else ItemType.LOST.value
        candidates = (
            db.execute(
                select(Item).where(
                    Item.type == opposite_type,
                    Item.status != WorkflowStatus.RETURNED.value,
                )
            )
            .scalars()
            .all()
        )

        # Refresh MatchingAgent threshold/window from live settings in case env changed in tests
        settings = get_settings()
        matcher = MatchingAgent(
            threshold=settings.match_threshold,
            time_window_hours=settings.time_window_hours,
        )
        candidate_matches = matcher.find_matches_for_item(item, list(candidates))

        created_matches: list[Match] = []
        items_by_id = {c.id: c for c in candidates}
        items_by_id[item.id] = item

        for cm in candidate_matches:
            existing = db.execute(
                select(Match).where(Match.lost_id == cm.lost_id, Match.found_id == cm.found_id)
            ).scalar_one_or_none()
            if existing is not None:
                existing.score = cm.score
                existing.breakdown = cm.breakdown
                created_matches.append(existing)
                continue

            match = Match(
                lost_id=cm.lost_id,
                found_id=cm.found_id,
                score=cm.score,
                breakdown=cm.breakdown,
                status=WorkflowStatus.MATCHED.value,
            )
            db.add(match)
            db.flush()

            lost_item = items_by_id[cm.lost_id]
            found_item = items_by_id[cm.found_id]
            lost_item.status = _advance_status(lost_item.status, WorkflowStatus.MATCHED)
            found_item.status = _advance_status(found_item.status, WorkflowStatus.MATCHED)

            self.notifications.notify_match_found(db, lost_item, found_item, match)
            created_matches.append(match)

        db.commit()
        db.refresh(item)
        for m in created_matches:
            db.refresh(m)
        return item, created_matches

    def _get_match_or_404(self, db: Session, match_id: int) -> Match:
        match = (
            db.execute(
                select(Match)
                .options(
                    joinedload(Match.lost_item),
                    joinedload(Match.found_item),
                    joinedload(Match.verification),
                )
                .where(Match.id == match_id)
            )
            .scalar_one_or_none()
        )
        if match is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")
        return match

    def start_verification(self, db: Session, match_id: int) -> tuple[Match, Verification]:
        """Generate or retrieve verification questions for a match (never exposing answers)."""
        settings = get_settings()
        match = self._get_match_or_404(db, match_id)

        if match.status == WorkflowStatus.RETURNED.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This item has already been returned.",
            )

        verification = match.verification
        if verification is not None and (
            verification.result == VerificationResult.LOCKED.value
            or verification.attempts >= settings.max_verification_attempts
        ):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Maximum verification attempts reached for this match.",
            )

        if verification is None:
            questions = self.verification.generate_questions(match.found_item)
            verification = Verification(
                match_id=match.id,
                questions=questions,
                attempts=0,
                result=VerificationResult.PENDING.value,
                confidence=0.0,
            )
            db.add(verification)

        if match.status != WorkflowStatus.VERIFIED.value:
            match.status = _advance_status(match.status, WorkflowStatus.VERIFYING)
            match.lost_item.status = _advance_status(match.lost_item.status, WorkflowStatus.VERIFYING)
            match.found_item.status = _advance_status(match.found_item.status, WorkflowStatus.VERIFYING)

        db.commit()
        db.refresh(match)
        db.refresh(verification)
        return match, verification

    def submit_verification_answers(
        self,
        db: Session,
        match_id: int,
        submitted_answers: list[dict],
    ) -> tuple[Match, Verification, str]:
        """Evaluate claimant answers, enforce max 3 attempts, update state machine & notify."""
        settings = get_settings()
        match = self._get_match_or_404(db, match_id)

        if match.status == WorkflowStatus.RETURNED.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This item has already been returned.",
            )

        verification = match.verification
        if verification is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification has not been started for this match. Call /verify/start first.",
            )

        if verification.result == VerificationResult.VERIFIED.value:
            return match, verification, "Ownership has already been verified."

        if (
            verification.result == VerificationResult.LOCKED.value
            or verification.attempts >= settings.max_verification_attempts
        ):
            verification.result = VerificationResult.LOCKED.value
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Maximum verification attempts ({settings.max_verification_attempts}) exceeded.",
            )

        evaluation = self.verification.evaluate_answers(
            questions_with_expected=verification.questions,
            submitted_answers=submitted_answers,
        )

        verification.attempts += 1
        verification.confidence = float(evaluation["confidence"])
        passed = bool(evaluation["verified"])

        if passed:
            verification.result = VerificationResult.VERIFIED.value
            match.status = _advance_status(match.status, WorkflowStatus.VERIFIED)
            match.lost_item.status = _advance_status(match.lost_item.status, WorkflowStatus.VERIFIED)
            match.found_item.status = _advance_status(match.found_item.status, WorkflowStatus.VERIFIED)
        elif verification.attempts >= settings.max_verification_attempts:
            verification.result = VerificationResult.LOCKED.value
        else:
            verification.result = VerificationResult.NOT_VERIFIED.value

        self.notifications.notify_verification_result(
            db=db,
            lost_item=match.lost_item,
            found_item=match.found_item,
            match=match,
            passed=passed,
            attempts=verification.attempts,
            max_attempts=settings.max_verification_attempts,
        )

        db.commit()
        db.refresh(match)
        db.refresh(verification)
        return match, verification, str(evaluation.get("reason", ""))

    def complete_handover(self, db: Session, match_id: int) -> Match:
        """Complete handover for a verified match and transition all statuses to RETURNED."""
        match = self._get_match_or_404(db, match_id)

        if match.status == WorkflowStatus.RETURNED.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Handover has already been completed for this match.",
            )
        if match.status != WorkflowStatus.VERIFIED.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ownership must be VERIFIED before arranging handover.",
            )

        match.status = WorkflowStatus.RETURNED.value
        match.lost_item.status = WorkflowStatus.RETURNED.value
        match.found_item.status = WorkflowStatus.RETURNED.value

        self.notifications.notify_handover_arranged(db, match.lost_item, match.found_item, match)
        db.commit()
        db.refresh(match)
        return match
