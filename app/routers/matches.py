"""Match listing, ownership verification, and handover routes."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.agents.coordinator import CoordinatorAgent
from app.config import get_settings
from app.db import get_db
from app.models import Item, ItemType, Match
from app.schemas import (
    HandoverOut,
    MatchOut,
    VerificationAnswerIn,
    VerificationQuestionOut,
    VerificationResultOut,
    VerificationStartOut,
)

router = APIRouter(prefix="/api/matches", tags=["matches"])


@router.get("/{lost_id}", response_model=list[MatchOut])
def get_matches_for_lost_item(lost_id: int, db: Session = Depends(get_db)) -> list[MatchOut]:
    """Retrieve ranked potential matches for a lost item report."""
    lost_item = db.get(Item, lost_id)
    if lost_item is None or lost_item.type != ItemType.LOST.value:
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
def start_verification(match_id: int, db: Session = Depends(get_db)) -> VerificationStartOut:
    """Start ownership verification and return questions only (never expected answers)."""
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
    db: Session = Depends(get_db),
) -> VerificationResultOut:
    """Submit claimant answers for ownership verification (max 3 attempts)."""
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
def arrange_handover(match_id: int, db: Session = Depends(get_db)) -> HandoverOut:
    """Complete handover for a verified match and mark items RETURNED."""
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
