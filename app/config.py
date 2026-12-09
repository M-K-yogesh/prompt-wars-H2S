"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings for FindIt."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "FindIt"
    app_env: str = "development"
    port: int = 8080

    # Gemini AI settings
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"

    # Database
    database_url: str = "sqlite:///./findit.db"

    # File upload settings (stored outside static root)
    upload_dir: str = "./uploads"
    max_upload_bytes: int = 3 * 1024 * 1024  # 3 MB

    # Matching & verification thresholds
    match_threshold: float = 50.0
    time_window_hours: int = 336  # 14 days
    max_verification_attempts: int = 3

    # Security / CORS
    cors_origins: str = "http://localhost:8080,http://127.0.0.1:8080"
    demo_login_enabled: bool = True
    session_cookie_name: str = "findit_session"
    session_ttl_days: int = 7

    # Optional email notifications (feature-flagged off by default)
    enable_email_notifications: bool = False
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "noreply@findit.local"

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        return origins or ["http://localhost:8080"]

    @property
    def upload_path(self) -> Path:
        return Path(self.upload_dir).resolve()


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
