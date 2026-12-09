"""Tests for upload validation, compression, and safe storage outside static root."""

import io
from pathlib import Path
from PIL import Image


def _make_test_image_bytes(fmt: str = "PNG", size: tuple[int, int] = (1600, 1200)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", size, color=(30, 120, 200))
    img.save(buf, format=fmt)
    return buf.getvalue()


def test_reject_invalid_mime_type_and_fake_image_bytes(client):
    # Disguised text file claiming image/jpeg
    resp = client.post(
        "/api/lost",
        data={
            "title": "Black Umbrella",
            "description": "Lost compact black umbrella near auditorium",
            "location": "Auditorium",
            "event_time": "2026-12-03T10:00:00Z",
            "reporter_name": "Sam",
            "reporter_contact": "sam@campus.edu",
        },
        files={"image": ("fake.jpg", b"not-a-real-jpeg-binary-content", "image/jpeg")},
    )
    assert resp.status_code == 400

    # Unsupported MIME type
    resp_mime = client.post(
        "/api/lost",
        data={
            "title": "Black Umbrella",
            "description": "Lost compact black umbrella near auditorium",
            "location": "Auditorium",
            "event_time": "2026-12-03T10:00:00Z",
            "reporter_name": "Sam",
            "reporter_contact": "sam@campus.edu",
        },
        files={"image": ("script.svg", b"<svg></svg>", "image/svg+xml")},
    )
    assert resp_mime.status_code == 400


def test_reject_oversize_upload(client):
    oversize = b"\xff\xd8\xff\xe0" + (b"0" * (3 * 1024 * 1024 + 100))
    resp = client.post(
        "/api/found",
        data={
            "title": "Silver Watch",
            "description": "Found silver analog watch near track field",
            "location": "Sports Field",
            "event_time": "2026-12-03T11:00:00Z",
            "reporter_name": "Lee",
            "reporter_contact": "lee@campus.edu",
            "hidden_details": "Engraved initials J.K. on back",
        },
        files={"image": ("big.jpg", oversize, "image/jpeg")},
    )
    assert resp.status_code == 413


def test_valid_image_is_resized_stored_outside_static_and_served(client, isolated_env):
    img_bytes = _make_test_image_bytes(fmt="JPEG", size=(2000, 1500))
    resp = client.post(
        "/api/found",
        data={
            "title": "Blue Backpack",
            "description": "Found blue Herschel backpack in cafeteria",
            "location": "Cafeteria",
            "event_time": "2026-12-03T13:00:00Z",
            "reporter_name": "Nina",
            "reporter_contact": "nina@campus.edu",
            "hidden_details": "Contains chemistry textbook and red pencil pouch",
        },
        files={"image": ("backpack.jpg", img_bytes, "image/jpeg")},
    )
    assert resp.status_code == 201
    item = resp.json()["item"]
    assert item["image_url"] == f"/api/items/{item['id']}/image"
    assert "hidden_details" not in item

    upload_dir: Path = isolated_env["upload_dir"]
    stored_files = list(upload_dir.iterdir())
    assert len(stored_files) == 1
    assert stored_files[0].name != "backpack.jpg"  # randomized UUID filename
    with Image.open(stored_files[0]) as saved_img:
        assert max(saved_img.size) <= 1280

    # Verify stored outside static root and served cleanly via API endpoint
    static_dir = Path("app/static").resolve()
    assert upload_dir.resolve() != static_dir
    img_resp = client.get(item["image_url"])
    assert img_resp.status_code == 200
    assert img_resp.headers["content-type"] == "image/jpeg"
