"""SQLAlchemy ORM models for FindIt."""

from datetime import datetime, timezone
from enum import StrEnum
from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> datetime:
    """Return current UTC timestamp."""
    return datetime.now(timezone.utc)


class ItemType(StrEnum):
    LOST = "lost"
    FOUND = "found"


class WorkflowStatus(StrEnum):
    REPORTED = "REPORTED"
    MATCHED = "MATCHED"
    VERIFYING = "VERIFYING"
    VERIFIED = "VERIFIED"
    RETURNED = "RETURNED"


class VerificationResult(StrEnum):
    PENDING = "pending"
    VERIFIED = "verified"
    NOT_VERIFIED = "not_verified"
    LOCKED = "locked"


class Item(Base):
    """Lost or found item report."""

    __tablename__ = "items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    type: Mapped[str] = mapped_column(String(10), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(60), nullable=False, default="other", index=True)
    attributes: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    # Found items only — never exposed in any API response schema.
    hidden_details: Mapped[str | None] = mapped_column(Text, nullable=True)
    image_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    location: Mapped[str] = mapped_column(String(200), nullable=False)
    event_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    reporter_name: Mapped[str] = mapped_column(String(100), nullable=False)
    reporter_contact: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=WorkflowStatus.REPORTED.value, index=True
    )
    analysis_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


    lost_matches: Mapped[list["Match"]] = relationship(
        "Match",
        foreign_keys="Match.lost_id",
        back_populates="lost_item",
        cascade="all, delete-orphan",
    )
    found_matches: Mapped[list["Match"]] = relationship(
        "Match",
        foreign_keys="Match.found_id",
        back_populates="found_item",
        cascade="all, delete-orphan",
    )


class Match(Base):
    """Candidate match between a lost item and a found item."""

    __tablename__ = "matches"
    __table_args__ = (UniqueConstraint("lost_id", "found_id", name="uq_match_lost_found"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    lost_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    found_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    score: Mapped[float] = mapped_column(Float, nullable=False)
    breakdown: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=WorkflowStatus.MATCHED.value, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


    lost_item: Mapped[Item] = relationship(
        "Item", foreign_keys=[lost_id], back_populates="lost_matches"
    )
    found_item: Mapped[Item] = relationship(
        "Item", foreign_keys=[found_id], back_populates="found_matches"
    )
    verification: Mapped["Verification | None"] = relationship(
        "Verification", back_populates="match", uselist=False, cascade="all, delete-orphan"
    )


class Verification(Base):
    """Ownership verification session for a match."""

    __tablename__ = "verifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    match_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("matches.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    # Stored as [{"id": 1, "question": "...", "expected_answer": "..."}].
    # expected_answer is strictly internal and never returned by API schemas.
    questions: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    result: Mapped[str] = mapped_column(
        String(20), nullable=False, default=VerificationResult.PENDING.value
    )
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    match: Mapped[Match] = relationship("Match", back_populates="verification")


class Notification(Base):
    """In-app notification for a reporter or claimant."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_contact: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )



class User(Base):
    """Registered user account."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    email: Mapped[str] = mapped_column(String(150), nullable=False, unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    salt: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    sessions: Mapped[list["UserSession"]] = relationship(
        "UserSession", back_populates="user", cascade="all, delete-orphan"
    )


class UserSession(Base):
    """Server-side session storing only SHA-256 hash of the session token."""

    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    user: Mapped[User] = relationship("User", back_populates="sessions")
