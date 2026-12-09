"""Match listing, ownership verification, and handover routes (session-protected)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.agents.coordinator import CoordinatorAgent
from app.config import get_settings
from app.db import get_db
from app.models import Item, ItemType, Match, User
from app.schemas import (
    HandoverOut,
    MatchOut,
    VerificationAnswerIn,
    VerificationQuestionOut,
    VerificationResultOut,
    VerificationStartOut,
)
from app.services.auth_service import get_current_user

router = APIRouter(prefix="/api/matches", tags=["matches"])


def _get_owned_match_or_404(db: Session, match_id: int, current_user: User) -> Match:
    match = (
        db.execute(
            select(Match)
            .options(joinedload(Match.lost_item), joinedload(Match.found_item))
            .where(Match.id == match_id)
        )
        .scalar_one_or_none()
    )
    if match is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")
    if (
        match.lost_item.reporter_contact != current_user.email
        and match.found_item.reporter_contact != current_user.email
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")
    return match


def _assert_can_verify(match: Match, current_user: User) -> None:
    if match.found_item.reporter_contact == current_user.email:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot verify ownership of an item you reported as found.",
        )
    if match.lost_item.reporter_contact != current_user.email:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")


@router.get("/{lost_id}", response_model=list[MatchOut])
def get_matches_for_lost_item(
    lost_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[MatchOut]:
    """Retrieve ranked potential matches for a lost item owned by the current user."""
    lost_item = db.get(Item, lost_id)
    if (
        lost_item is None
        or lost_item.type != ItemType.LOST.value
        or lost_item.reporter_contact != current_user.email
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lost item report not found.")

    matches = (
        db.execute(
            select(Match)
            .options(joinedload(Match.lost_item), joinedload(Match.found_item))
            .where(Match.lost_id == lost_id)
            .order_by(Match.score.desc())
        )
        .scalars()
        .all()
    )
    return [MatchOut.from_orm_match(m) for m in matches]


@router.post("/{match_id}/verify/start", response_model=VerificationStartOut)
def start_verification(
    match_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VerificationStartOut:
    """Start ownership verification and return questions only (never expected answers)."""
    match = _get_owned_match_or_404(db, match_id, current_user)
    _assert_can_verify(match, current_user)

    settings = get_settings()
    coordinator = CoordinatorAgent()
    match, verification = coordinator.start_verification(db, match_id)

    questions = [
        VerificationQuestionOut(id=int(q["id"]), question=str(q["question"]))
        for q in (verification.questions or [])
    ]
    return VerificationStartOut(
        match_id=match.id,
        status=match.status,
        attempts=verification.attempts,
        max_attempts=settings.max_verification_attempts,
        questions=questions,
    )


@router.post("/{match_id}/verify/answer", response_model=VerificationResultOut)
def submit_verification_answers(
    match_id: int,
    payload: VerificationAnswerIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VerificationResultOut:
    """Submit claimant answers for ownership verification (max 3 attempts)."""
    match = _get_owned_match_or_404(db, match_id, current_user)
    _assert_can_verify(match, current_user)

    settings = get_settings()
    coordinator = CoordinatorAgent()
    submitted = [{"question_id": a.question_id, "answer": a.answer} for a in payload.answers]
    match, verification, reason = coordinator.submit_verification_answers(db, match_id, submitted)

    remaining = max(0, settings.max_verification_attempts - verification.attempts)
    return VerificationResultOut(
        match_id=match.id,
        result=verification.result,
        confidence=round(float(verification.confidence), 3),
        attempts=verification.attempts,
        remaining_attempts=remaining,
        match_status=match.status,
        message=reason or f"Verification status: {verification.result}",
    )


@router.post("/{match_id}/handover", response_model=HandoverOut)
def arrange_handover(
    match_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HandoverOut:
    """Complete handover for a verified match owned by the current user."""
    _get_owned_match_or_404(db, match_id, current_user)
    coordinator = CoordinatorAgent()
    match = coordinator.complete_handover(db, match_id)
    return HandoverOut(
        match_id=match.id,
        match_status=match.status,
        lost_status=match.lost_item.status,
        found_status=match.found_item.status,
        message="Handover confirmed! Both reports have been marked RETURNED.",
        owner_contact=match.lost_item.reporter_contact,
        finder_contact=match.found_item.reporter_contact,
    )
