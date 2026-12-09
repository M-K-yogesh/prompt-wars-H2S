"""Health check endpoint."""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.schemas import HealthOut

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthOut)
def health_check(db: Session = Depends(get_db)) -> HealthOut:
    """Verify service and database health."""
    settings = get_settings()
    db.execute(select(1))
    ai_mode = "gemini" if settings.gemini_api_key else "fallback"
    return HealthOut(
        status="ok",
        app=settings.app_name,
        database="ok",
        ai_mode=ai_mode,
        gemini_model=settings.gemini_model,
    )
