"""NotificationAgent: creates in-app notifications and optional flagged emails."""

from sqlalchemy.orm import Session

from app.models import Item, Match, Notification
from app.services.email_service import send_optional_email


class NotificationAgent:
    """Dispatches in-app notifications for key workflow lifecycle events."""

    @staticmethod
    def _create_notification(
        db: Session,
        user_contact: str,
        message: str,
        email_subject: str | None = None,
    ) -> Notification:
        note = Notification(user_contact=user_contact, message=message, read=False)
        db.add(note)
        if email_subject:
            send_optional_email(user_contact, email_subject, message)
        return note

    def notify_match_found(self, db: Session, lost_item: Item, found_item: Item, match: Match) -> list[Notification]:
        """Notify both lost reporter and finder when a potential match is discovered."""
        score_pct = round(float(match.score), 1)
        lost_msg = (
            f"Potential match found ({score_pct}% confidence) for your lost '{lost_item.title}' "
            f"near '{found_item.location}'. Start ownership verification on Match #{match.id}."
        )
        found_msg = (
            f"Your found '{found_item.title}' matched a lost report ('{lost_item.title}', "
            f"{score_pct}% confidence, Match #{match.id})."
        )
        n1 = self._create_notification(
            db,
            lost_item.reporter_contact,
            lost_msg,
            email_subject=f"FindIt: Potential match for {lost_item.title}",
        )
        n2 = self._create_notification(
            db,
            found_item.reporter_contact,
            found_msg,
            email_subject=f"FindIt: Match discovered for found {found_item.title}",
        )
        return [n1, n2]

    def notify_verification_result(
        self,
        db: Session,
        lost_item: Item,
        found_item: Item,
        match: Match,
        passed: bool,
        attempts: int,
        max_attempts: int,
    ) -> list[Notification]:
        """Notify claimant and finder about verification pass or failure."""
        if passed:
            owner_msg = (
                f"Ownership verified for '{lost_item.title}' (Match #{match.id})! "
                f"You can now arrange handover with {found_item.reporter_name} ({found_item.reporter_contact})."
            )
            finder_msg = (
                f"Owner verified for found '{found_item.title}' (Match #{match.id}). "
                f"Claimant {lost_item.reporter_name} ({lost_item.reporter_contact}) is cleared for handover."
            )
            return [
                self._create_notification(db, lost_item.reporter_contact, owner_msg, "FindIt: Ownership verified"),
                self._create_notification(db, found_item.reporter_contact, finder_msg, "FindIt: Claimant verified"),
            ]

        remaining = max(0, max_attempts - attempts)
        if remaining > 0:
            fail_msg = (
                f"Verification failed for '{lost_item.title}' (Match #{match.id}). "
                f"You have {remaining} attempt(s) remaining."
            )
        else:
            fail_msg = (
                f"Verification locked for '{lost_item.title}' (Match #{match.id}) after "
                f"{max_attempts} failed attempts."
            )
        return [
            self._create_notification(db, lost_item.reporter_contact, fail_msg, "FindIt: Verification update")
        ]

    def notify_handover_arranged(
        self, db: Session, lost_item: Item, found_item: Item, match: Match
    ) -> list[Notification]:
        """Notify both parties when handover is completed / arranged."""
        owner_msg = (
            f"Handover arranged for '{lost_item.title}' (Match #{match.id}). "
            f"Item marked RETURNED. Finder contact: {found_item.reporter_contact}."
        )
        finder_msg = (
            f"Handover arranged for found '{found_item.title}' (Match #{match.id}). "
            f"Item marked RETURNED. Owner contact: {lost_item.reporter_contact}."
        )
        return [
            self._create_notification(db, lost_item.reporter_contact, owner_msg, "FindIt: Handover arranged"),
            self._create_notification(db, found_item.reporter_contact, finder_msg, "FindIt: Item returned"),
        ]
