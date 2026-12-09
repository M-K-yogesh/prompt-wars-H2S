"""Authentication routes: register, login, logout, me, and demo login."""

import secrets
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import User
from app.schemas import LoginIn, RegisterIn, UserOut
from app.services.auth_service import (
    check_login_rate_limit,
    clear_failed_logins,
    clear_user_session,
    create_user_session,
    get_current_user,
    hash_password,
    record_failed_login,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterIn, response: Response, db: Session = Depends(get_db)) -> UserOut:
    """Register a new user account and start a session."""
    existing = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    pw_hash, salt = hash_password(payload.password)
    user = User(
        name=payload.name,
        email=payload.email,
        password_hash=pw_hash,
        salt=salt,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    create_user_session(db, user, response)
    return UserOut.model_validate(user)


@router.post("/login", response_model=UserOut)
def login(
    payload: LoginIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> UserOut:
    """Authenticate user with email + password and set HttpOnly session cookie."""
    check_login_rate_limit(payload.email, request)

    user = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()
    if user is None or not verify_password(payload.password, user.password_hash, user.salt):
        record_failed_login(payload.email, request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    clear_failed_logins(payload.email, request)
    create_user_session(db, user, response)
    return UserOut.model_validate(user)


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> dict[str, str]:
    """Invalidate current session and clear cookie."""
    clear_user_session(db, request, response)
    return {"message": "Logged out."}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    """Return currently authenticated user or 401."""
    return UserOut.model_validate(current_user)


@router.post("/demo", response_model=UserOut)
def demo_login(response: Response, db: Session = Depends(get_db)) -> UserOut:
    """Log in as the demo account when DEMO_LOGIN_ENABLED is true."""
    settings = get_settings()
    if not settings.demo_login_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo login is disabled.",
        )

    demo_email = "demo@campus.edu"
    user = db.execute(select(User).where(User.email == demo_email)).scalar_one_or_none()
    if user is None:
        pw_hash, salt = hash_password(secrets.token_urlsafe(16))
        user = User(
            name="Demo Student",
            email=demo_email,
            password_hash=pw_hash,
            salt=salt,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    create_user_session(db, user, response)
    return UserOut.model_validate(user)
