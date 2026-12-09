"""Lost & Found item reporting, listing, and image retrieval routes."""

from datetime import datetime
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.agents.coordinator import CoordinatorAgent
from app.db import get_db
from app.models import Item, ItemType, Match, Notification, WorkflowStatus
from app.schemas import (
    DashboardKpisOut,
    DashboardOut,
    ItemPublic,
    ItemReportInput,
    MatchOut,
    NotificationOut,
    ReportResponse,
)
from app.services.image_service import resolve_stored_image, validate_and_save_upload

router = APIRouter(prefix="/api", tags=["items"])


def _parse_report_form(
    title: str,
    description: str,
    category: str | None,
    location: str,
    event_time: datetime,
    reporter_name: str,
    reporter_contact: str,
    hidden_details: str | None = None,
) -> ItemReportInput:
    try:
        return ItemReportInput(
            title=title,
            description=description,
            category=category,
            location=location,
            event_time=event_time,
            reporter_name=reporter_name,
            reporter_contact=reporter_contact,
            hidden_details=hidden_details,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.errors(),
        ) from exc


async def _handle_item_submission(
    item_type: ItemType,
    db: Session,
    title: str,
    description: str,
    category: str | None,
    location: str,
    event_time: datetime,
    reporter_name: str,
    reporter_contact: str,
    hidden_details: str | None,
    image: UploadFile | None,
) -> ReportResponse:
    validated = _parse_report_form(
        title=title,
        description=description,
        category=category,
        location=location,
        event_time=event_time,
        reporter_name=reporter_name,
        reporter_contact=reporter_contact,
        hidden_details=hidden_details,
    )

    stored_filename, mime_type = await validate_and_save_upload(image)
    image_bytes: bytes | None = None
    if stored_filename:
        resolved = resolve_stored_image(stored_filename)
        if resolved:
            image_bytes = resolved[0].read_bytes()

    coordinator = CoordinatorAgent()
    item, matches = coordinator.process_report(
        db=db,
        item_type=item_type,
        title=validated.title,
        description=validated.description,
        category_hint=validated.category,
        location=validated.location,
        event_time=validated.event_time,
        reporter_name=validated.reporter_name,
        reporter_contact=validated.reporter_contact,
        hidden_details=validated.hidden_details,
        image_path=stored_filename,
        image_bytes=image_bytes,
        mime_type=mime_type,
    )

    return ReportResponse(
        item=ItemPublic.from_orm_item(item),
        matches=[MatchOut.from_orm_match(m) for m in matches],
    )


@router.post("/lost", response_model=ReportResponse, status_code=status.HTTP_201_CREATED)
async def report_lost_item(
    title: str = Form(...),
    description: str = Form(...),
    location: str = Form(...),
    event_time: datetime = Form(...),
    reporter_name: str = Form(...),
    reporter_contact: str = Form(...),
    category: str | None = Form(default=None),
    image: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> ReportResponse:
    """Report a lost item and automatically search for matching found items."""
    return await _handle_item_submission(
        item_type=ItemType.LOST,
        db=db,
        title=title,
        description=description,
        category=category,
        location=location,
        event_time=event_time,
        reporter_name=reporter_name,
        reporter_contact=reporter_contact,
        hidden_details=None,
        image=image,
    )


@router.post("/found", response_model=ReportResponse, status_code=status.HTTP_201_CREATED)
async def report_found_item(
    title: str = Form(...),
    description: str = Form(...),
    location: str = Form(...),
    event_time: datetime = Form(...),
    reporter_name: str = Form(...),
    reporter_contact: str = Form(...),
    hidden_details: str | None = Form(default=None),
    category: str | None = Form(default=None),
    image: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
) -> ReportResponse:
    """Report a found item (with private hidden_details) and automatically match lost items."""
    return await _handle_item_submission(
        item_type=ItemType.FOUND,
        db=db,
        title=title,
        description=description,
        category=category,
        location=location,
        event_time=event_time,
        reporter_name=reporter_name,
        reporter_contact=reporter_contact,
        hidden_details=hidden_details,
        image=image,
    )


@router.get("/items", response_model=list[ItemPublic])
def list_items(
    type: str | None = Query(default=None, pattern="^(lost|found)$"),
    category: str | None = Query(default=None, max_length=60),
    status_filter: str | None = Query(default=None, alias="status", max_length=20),
    contact: str | None = Query(default=None, max_length=150),
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> list[ItemPublic]:
    """List lost/found items with optional filters. Never exposes hidden_details."""
    stmt = select(Item)
    if type:
        stmt = stmt.where(Item.type == type)
    if category:
        stmt = stmt.where(Item.category == category.strip().lower())
    if status_filter:
        stmt = stmt.where(Item.status == status_filter.strip().upper())
    if contact:
        stmt = stmt.where(Item.reporter_contact == contact.strip())
    if q:
        like_term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Item.title.ilike(like_term),
                Item.description.ilike(like_term),
                Item.location.ilike(like_term),
            )
        )

    stmt = stmt.order_by(Item.created_at.desc()).limit(limit)
    items = db.execute(stmt).scalars().all()
    return [ItemPublic.from_orm_item(i) for i in items]


@router.get("/items/{item_id}", response_model=ItemPublic)
def get_item(item_id: int, db: Session = Depends(get_db)) -> ItemPublic:
    """Get public details for a single item."""
    item = db.get(Item, item_id)
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    return ItemPublic.from_orm_item(item)


@router.get("/items/{item_id}/image", include_in_schema=False)
def get_item_image(item_id: int, db: Session = Depends(get_db)):
    """Serve an uploaded item image safely from outside the static root."""
    item = db.get(Item, item_id)
    if item is None or not item.image_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found.")
    resolved = resolve_stored_image(item.image_path)
    if resolved is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image file unavailable.")
    path, mime_type = resolved
    return FileResponse(path, media_type=mime_type)


@router.get("/dashboard", response_model=DashboardOut)
def get_dashboard(
    contact: str = Query(..., min_length=1, max_length=150),
    db: Session = Depends(get_db),
) -> DashboardOut:
    """Return KPI counts, user's reports, and recent notifications for a contact."""
    cleaned = contact.strip()
    user_items = (
        db.execute(
            select(Item)
            .where(Item.reporter_contact == cleaned)
            .order_by(Item.created_at.desc())
        )
        .scalars()
        .all()
    )
    item_ids = [i.id for i in user_items]

    matches: list[Match] = []
    if item_ids:
        matches = (
            db.execute(
                select(Match).where(
                    or_(Match.lost_id.in_(item_ids), Match.found_id.in_(item_ids))
                )
            )
            .scalars()
            .all()
        )

    notifications = (
        db.execute(
            select(Notification)
            .where(Notification.user_contact == cleaned)
            .order_by(Notification.created_at.desc(), Notification.id.desc())
            .limit(10)
        )
        .scalars()
        .all()
    )
    unread_count = sum(1 for n in notifications if not n.read)

    kpis = DashboardKpisOut(
        active_reports=sum(1 for i in user_items if i.status != WorkflowStatus.RETURNED.value),
        matches_found=len(matches),
        ready_for_handover=sum(
            1 for m in matches if m.status == WorkflowStatus.VERIFIED.value
        ),
        items_reunited=sum(1 for i in user_items if i.status == WorkflowStatus.RETURNED.value),
    )

    return DashboardOut(
        contact=cleaned,
        kpis=kpis,
        reports=[ItemPublic.from_orm_item(i) for i in user_items],
        notifications=[NotificationOut.model_validate(n) for n in notifications],
        unread_count=unread_count,
    )
