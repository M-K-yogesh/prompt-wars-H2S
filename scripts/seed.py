"""Seed script with 6 lightweight campus Lost & Found demo items (no large images)."""

import argparse
from datetime import datetime, timedelta, timezone
import os
import secrets
from sqlalchemy import func, select

from app.agents.coordinator import CoordinatorAgent
from app.db import SessionLocal, init_db
from app.models import Item, ItemType, Match, Notification, User, UserSession, Verification
from app.services.auth_service import hash_password


def seed_demo_data(reset: bool = False) -> None:
    """Populate the database with 6 realistic demo items and trigger auto-matching."""
    init_db()
    db = SessionLocal()
    try:
        if reset:
            db.query(Notification).delete()
            db.query(Verification).delete()
            db.query(Match).delete()
            db.query(Item).delete()
            db.query(UserSession).delete()
            db.query(User).delete()
            db.commit()

        # Ensure demo user exists
        demo_email = "demo@campus.edu"
        demo_user = db.execute(select(User).where(User.email == demo_email)).scalar_one_or_none()
        if demo_user is None:
            demo_pw = os.environ.get("DEMO_USER_PASSWORD") or secrets.token_urlsafe(12)
            pw_hash, salt = hash_password(demo_pw)
            demo_user = User(name="Demo Student", email=demo_email, password_hash=pw_hash, salt=salt)
            db.add(demo_user)
            db.commit()
            print(f"Created demo user {demo_email} (password: {demo_pw})")

        existing_count = db.execute(select(func.count(Item.id))).scalar_one()
        if existing_count > 0:
            print(f"Database already has {existing_count} item(s). Use --reset to reseed.")
            return

        now = datetime.now(timezone.utc)
        coordinator = CoordinatorAgent()

        demo_reports = [
            # Lost items
            {
                "item_type": ItemType.LOST,
                "title": "Black Sony WH-1000XM5 Headphones",
                "description": "Black over-ear Sony wireless headphones in dark grey fabric case with small scratch on left earcup.",
                "category_hint": "electronics",
                "location": "Main Library 2nd Floor",
                "event_time": now - timedelta(hours=18),
                "reporter_name": "Jordan Lee",
                "reporter_contact": "jordan@campus.edu",
                "hidden_details": None,
            },
            {
                "item_type": ItemType.LOST,
                "title": "Brown Fossil Leather Wallet",
                "description": "Slim brown leather bifold wallet lost near the Student Union food court.",
                "category_hint": "wallet",
                "location": "Student Union",
                "event_time": now - timedelta(hours=10),
                "reporter_name": "Maya Patel",
                "reporter_contact": "maya@campus.edu",
                "hidden_details": None,
            },
            {
                "item_type": ItemType.LOST,
                "title": "Blue HydroFlask Water Bottle",
                "description": "Cobalt blue 32oz stainless steel HydroFlask bottle with a mountain sticker.",
                "category_hint": "bottle",
                "location": "Campus Recreation Center",
                "event_time": now - timedelta(days=2),
                "reporter_name": "Samira Chen",
                "reporter_contact": "samira@campus.edu",
                "hidden_details": None,
            },
            # Found items (2 strong matches + 1 unmatched extra)
            {
                "item_type": ItemType.FOUND,
                "title": "Sony Wireless Over-Ear Headphones",
                "description": "Found black Sony headphones inside a grey zippered case on a library study table.",
                "category_hint": "electronics",
                "location": "Main Library Quiet Zone",
                "event_time": now - timedelta(hours=16),
                "reporter_name": "Alex Rivera",
                "reporter_contact": "alex@campus.edu",
                "hidden_details": "sticker: NASA shuttle inside case; cable: short orange USB-C",
            },
            {
                "item_type": ItemType.FOUND,
                "title": "Brown Leather Bifold Wallet",
                "description": "Found brown Fossil leather wallet on a bench outside Student Union.",
                "category_hint": "wallet",
                "location": "Student Union Entrance",
                "event_time": now - timedelta(hours=8),
                "reporter_name": "Taylor Brooks",
                "reporter_contact": "taylor@campus.edu",
                "hidden_details": "ID card name: Maya Patel; charm: tiny gold star; emergency note: 4829",
            },
            {
                "item_type": ItemType.FOUND,
                "title": "Silver Honda Key Fob on Lanyard",
                "description": "Found silver car key fob with two brass keys near Science Hall parking lot.",
                "category_hint": "keys",
                "location": "Science Hall Lot B",
                "event_time": now - timedelta(hours=5),
                "reporter_name": "Chris Park",
                "reporter_contact": "chris@campus.edu",
                "hidden_details": "lanyard color: forest green; tag: gym locker #14",
            },
        ]

        total_matches = 0
        for report in demo_reports:
            item, matches = coordinator.process_report(db=db, **report)
            total_matches += len(matches)
            print(f"Seeded {item.type.upper()} #{item.id}: {item.title} (matches={len(matches)})")

        print(f"Done! Seeded 6 demo items and {total_matches} automatic match(es).")
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed FindIt database with demo items.")
    parser.add_argument("--reset", action="store_true", help="Clear existing data before seeding.")
    args = parser.parse_args()
    seed_demo_data(reset=args.reset)
