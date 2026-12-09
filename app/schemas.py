"""Pydantic validation and public response schemas."""

import re
from datetime import datetime, timezone
from typing import Any
from pydantic import BaseModel, ConfigDict, Field, field_validator


_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def sanitize_text(value: str) -> str:
    """Trim whitespace and strip unsafe ASCII control characters."""
    cleaned = _CONTROL_CHARS_RE.sub("", value).strip()
    return cleaned


class ItemReportInput(BaseModel):
    """Validated input fields for reporting a lost or found item."""

    title: str = Field(..., min_length=2, max_length=150)
    description: str = Field(..., min_length=5, max_length=2000)
    category: str | None = Field(default=None, max_length=60)
    location: str = Field(..., min_length=2, max_length=200)
    event_time: datetime
    reporter_name: str = Field(..., min_length=2, max_length=100)
    reporter_contact: str = Field(..., min_length=3, max_length=150)
    hidden_details: str | None = Field(default=None, max_length=1000)

    @field_validator(
        "title",
        "description",
        "location",
        "reporter_name",
        "reporter_contact",
        mode="before",
    )
    @classmethod
    def clean_required_text(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError("Must be a text string")
        cleaned = sanitize_text(v)
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("category", "hidden_details", mode="before")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = sanitize_text(str(v))
        return cleaned or None

    @field_validator("event_time")
    @classmethod
    def ensure_timezone(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            return v.replace(tzinfo=timezone.utc)
        return v.astimezone(timezone.utc)


class ItemPublic(BaseModel):
    """Public representation of an Item. Never exposes hidden_details."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    type: str
    title: str
    description: str
    category: str
    attributes: dict[str, Any]
    image_url: str | None = None
    location: str
    event_time: datetime
    reporter_name: str
    reporter_contact: str
    status: str
    created_at: datetime

    @classmethod
    def from_orm_item(cls, item: Any) -> "ItemPublic":
        image_url = f"/api/items/{item.id}/image" if item.image_path else None
        return cls(
            id=item.id,
            type=item.type,
            title=item.title,
            description=item.description,
            category=item.category,
            attributes=item.attributes or {},
            image_url=image_url,
            location=item.location,
            event_time=item.event_time,
            reporter_name=item.reporter_name,
            reporter_contact=item.reporter_contact,
            status=item.status,
            created_at=item.created_at,
        )


class MatchOut(BaseModel):
    """Public match representation with score breakdown."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    lost_id: int
    found_id: int
    score: float
    breakdown: dict[str, Any]
    status: str
    created_at: datetime
    lost_item: ItemPublic | None = None
    found_item: ItemPublic | None = None

    @classmethod
    def from_orm_match(cls, match: Any, include_items: bool = True) -> "MatchOut":
        return cls(
            id=match.id,
            lost_id=match.lost_id,
            found_id=match.found_id,
            score=round(float(match.score), 2),
            breakdown=match.breakdown or {},
            status=match.status,
            created_at=match.created_at,
            lost_item=ItemPublic.from_orm_item(match.lost_item)
            if include_items and match.lost_item is not None
            else None,
            found_item=ItemPublic.from_orm_item(match.found_item)
            if include_items and match.found_item is not None
            else None,
        )


class ReportResponse(BaseModel):
    """Response after reporting a lost or found item and triggering coordination."""

    item: ItemPublic
    matches: list[MatchOut] = Field(default_factory=list)


class VerificationQuestionOut(BaseModel):
    """Ownership verification question without expected answers."""

    id: int
    question: str


class VerificationStartOut(BaseModel):
    """Payload returned when starting or resuming ownership verification."""

    match_id: int
    status: str
    attempts: int
    max_attempts: int
    questions: list[VerificationQuestionOut]


class VerificationAnswerItem(BaseModel):
    """Single answer submitted by a claimant."""

    question_id: int = Field(..., ge=1)
    answer: str = Field(..., min_length=1, max_length=500)

    @field_validator("answer", mode="before")
    @classmethod
    def clean_answer(cls, v: str) -> str:
        cleaned = sanitize_text(str(v))
        if not cleaned:
            raise ValueError("Answer cannot be empty")
        return cleaned


class VerificationAnswerIn(BaseModel):
    """Claimant answers payload."""

    answers: list[VerificationAnswerItem] = Field(..., min_length=1, max_length=5)


class VerificationResultOut(BaseModel):
    """Result of evaluating claimant answers."""

    match_id: int
    result: str
    confidence: float
    attempts: int
    remaining_attempts: int
    match_status: str
    message: str


class HandoverOut(BaseModel):
    """Result of completing item handover."""

    match_id: int
    match_status: str
    lost_status: str
    found_status: str
    message: str
    owner_contact: str
    finder_contact: str


class NotificationOut(BaseModel):
    """In-app notification schema."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    user_contact: str
    message: str
    read: bool
    created_at: datetime


class HealthOut(BaseModel):
    """Health check response."""

    status: str
    app: str
    database: str
    ai_mode: str
    gemini_model: str


class DashboardKpisOut(BaseModel):
    """KPI summary counts for a user's dashboard."""

    active_reports: int
    matches_found: int
    ready_for_handover: int
    items_reunited: int


class DashboardOut(BaseModel):
    """Aggregated dashboard payload for a user contact."""

    contact: str
    kpis: DashboardKpisOut
    reports: list[ItemPublic]
    notifications: list[NotificationOut]
    unread_count: int


_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterIn(BaseModel):
    """Validated user registration payload."""

    name: str = Field(..., min_length=1, max_length=60)
    email: str = Field(..., min_length=3, max_length=150)
    password: str = Field(..., min_length=8, max_length=128)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, v: str) -> str:
        cleaned = sanitize_text(str(v))
        if not cleaned:
            raise ValueError("Name cannot be blank")
        return cleaned

    @field_validator("email", mode="before")
    @classmethod
    def clean_email(cls, v: str) -> str:
        cleaned = sanitize_text(str(v)).lower()
        if not _EMAIL_REGEX.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned


class LoginIn(BaseModel):
    """Validated user login payload."""

    email: str = Field(..., min_length=3, max_length=150)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = sanitize_text(str(v)).lower()
        if not _EMAIL_REGEX.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned


class UserOut(BaseModel):
    """Public user profile returned by auth endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
