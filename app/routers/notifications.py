"""In-app notification routes."""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Notification
from app.schemas import NotificationOut

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.get("", response_model=list[NotificationOut])
def list_notifications(
    contact: str = Query(..., min_length=1, max_length=150),
    db: Session = Depends(get_db),
) -> list[NotificationOut]:
    """List in-app notifications for a given user contact."""
    cleaned = contact.strip()
    rows = (
        db.execute(
            select(Notification)
            .where(Notification.user_contact == cleaned)
            .order_by(Notification.created_at.desc(), Notification.id.desc())
        )
        .scalars()
        .all()
    )
    return [NotificationOut.model_validate(r) for r in rows]


@router.patch("/{notification_id}/read", response_model=NotificationOut)
def mark_notification_read(
    notification_id: int,
    db: Session = Depends(get_db),
) -> NotificationOut:
    """Mark a notification as read."""
    note = db.get(Notification, notification_id)
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    note.read = True
    db.commit()
    db.refresh(note)
    return NotificationOut.model_validate(note)
