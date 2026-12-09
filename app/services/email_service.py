"""Optional email notification service gated behind ENABLE_EMAIL_NOTIFICATIONS."""

from email.message import EmailMessage
import logging
import re
import smtplib

from app.config import get_settings

logger = logging.getLogger(__name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def send_optional_email(recipient: str, subject: str, body: str) -> bool:
    """Send an email only when feature flag is enabled and recipient is a valid email."""
    settings = get_settings()
    if not settings.enable_email_notifications:
        return False
    if not _EMAIL_RE.match(recipient.strip()):
        return False
    if not settings.smtp_host:
        logger.info("Email notifications enabled but SMTP_HOST is not configured; skipping.")
        return False

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.smtp_from
    msg["To"] = recipient.strip()
    msg.set_content(body)

    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
            server.starttls()
            if settings.smtp_username and settings.smtp_password:
                server.login(settings.smtp_username, settings.smtp_password)
            server.send_message(msg)
        return True
    except Exception as exc:
        logger.warning("Optional email send failed: %s", exc)
        return False
