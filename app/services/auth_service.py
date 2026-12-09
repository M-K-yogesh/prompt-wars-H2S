"""Authentication, scrypt password hashing, server-side sessions, and rate limiting."""

from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
import time
from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import User, UserSession

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32

_RATE_LIMIT_MAX_FAILS = 5
_RATE_LIMIT_WINDOW_SEC = 15 * 60
_failed_logins: dict[str, deque[float]] = defaultdict(deque)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    """Hash password with hashlib.scrypt and a random per-user salt."""
    salt = salt_hex or secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=bytes.fromhex(salt),
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return derived.hex(), salt


def verify_password(password: str, expected_hash_hex: str, salt_hex: str) -> bool:
    """Verify password in constant time using hmac.compare_digest."""
    computed_hex, _ = hash_password(password, salt_hex=salt_hex)
    return hmac.compare_digest(computed_hex, expected_hash_hex)


def hash_session_token(raw_token: str) -> str:
    """Return SHA-256 hex digest of a session token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_user_session(db: Session, user: User, response: Response) -> None:
    """Create a server-side session and set HttpOnly cookie."""
    settings = get_settings()
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    expires_at = utcnow() + timedelta(days=settings.session_ttl_days)

    sess = UserSession(token_hash=token_hash, user_id=user.id, expires_at=expires_at)
    db.add(sess)
    db.commit()

    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=(settings.app_env.lower() == "production"),
        path="/",
        max_age=settings.session_ttl_days * 24 * 3600,
    )


def clear_user_session(db: Session, request: Request, response: Response) -> None:
    """Delete server-side session and clear cookie."""
    settings = get_settings()
    raw_token = request.cookies.get(settings.session_cookie_name)
    if raw_token:
        db.execute(delete(UserSession).where(UserSession.token_hash == hash_session_token(raw_token)))
        db.commit()
    response.delete_cookie(key=settings.session_cookie_name, path="/")


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    """FastAPI dependency returning the authenticated User or raising 401."""
    settings = get_settings()
    raw_token = request.cookies.get(settings.session_cookie_name)
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    sess = db.execute(
        select(UserSession).where(UserSession.token_hash == hash_session_token(raw_token))
    ).scalar_one_or_none()
    if sess is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session.")

    expires = sess.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires <= utcnow():
        db.delete(sess)
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired.")

    user = db.get(User, sess.user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found.")
    return user


def _rate_limit_key(email: str, request: Request) -> str:
    client_ip = request.client.host if request.client else "unknown"
    return f"{email.lower()}|{client_ip}"


def check_login_rate_limit(email: str, request: Request) -> None:
    """Enforce max 5 failed logins per email+IP per 15 minutes."""
    key = _rate_limit_key(email, request)
    now = time.monotonic()
    q = _failed_logins[key]
    while q and (now - q[0]) > _RATE_LIMIT_WINDOW_SEC:
        q.popleft()
    if len(q) >= _RATE_LIMIT_MAX_FAILS:
        retry_after = max(1, int(_RATE_LIMIT_WINDOW_SEC - (now - q[0])))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )


def record_failed_login(email: str, request: Request) -> None:
    key = _rate_limit_key(email, request)
    _failed_logins[key].append(time.monotonic())


def clear_failed_logins(email: str, request: Request) -> None:
    _failed_logins.pop(_rate_limit_key(email, request), None)


def reset_rate_limiter() -> None:
    """Clear in-memory rate limit state (for tests)."""
    _failed_logins.clear()
