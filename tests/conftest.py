"""Pytest fixtures providing an isolated SQLite DB, upload dir, and TestClient."""

from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import config, db as app_db
from app.main import create_app


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Configure isolated SQLite database and upload directory per test."""
    db_file = tmp_path / "test_findit.db"
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    monkeypatch.setenv("UPLOAD_DIR", str(upload_dir))
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setenv("MATCH_THRESHOLD", "50.0")
    monkeypatch.setenv("TIME_WINDOW_HOURS", "336")
    monkeypatch.setenv("MAX_VERIFICATION_ATTEMPTS", "3")
    monkeypatch.setenv("ENABLE_EMAIL_NOTIFICATIONS", "false")

    config.get_settings.cache_clear()
    settings = config.get_settings()

    test_engine = create_engine(
        settings.database_url,
        connect_args={"check_same_thread": False},
        future=True,
    )
    TestSessionLocal = sessionmaker(
        autocommit=False, autoflush=False, bind=test_engine, expire_on_commit=False
    )

    monkeypatch.setattr(app_db, "engine", test_engine)
    monkeypatch.setattr(app_db, "SessionLocal", TestSessionLocal)
    app_db.init_db()

    yield {"settings": settings, "upload_dir": upload_dir, "SessionLocal": TestSessionLocal}

    test_engine.dispose()
    config.get_settings.cache_clear()


@pytest.fixture()
def db_session(isolated_env):
    """Provide a SQLAlchemy session bound to the isolated test DB."""
    session = isolated_env["SessionLocal"]()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(isolated_env) -> TestClient:
    """Provide a FastAPI TestClient using the isolated test environment."""
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client
