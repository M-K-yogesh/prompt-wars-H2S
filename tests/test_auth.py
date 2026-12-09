"""Authentication, session, CSRF, rate-limit, and user-isolation tests."""

from fastapi.testclient import TestClient

from app.services.auth_service import hash_password


def test_register_success_duplicate_weak_password_and_invalid_email(anon_client):
    ok = anon_client.post(
        "/api/auth/register",
        json={"name": "Alice", "email": "alice@campus.edu", "password": "StrongPassword123"},
    )
    assert ok.status_code == 201
    assert ok.json()["email"] == "alice@campus.edu"

    dup = anon_client.post(
        "/api/auth/register",
        json={"name": "Alice Two", "email": "alice@campus.edu", "password": "StrongPassword123"},
    )
    assert dup.status_code == 409

    weak = anon_client.post(
        "/api/auth/register",
        json={"name": "Bob", "email": "bob@campus.edu", "password": "short"},
    )
    assert weak.status_code == 422

    bad_email = anon_client.post(
        "/api/auth/register",
        json={"name": "Bob", "email": "not-an-email", "password": "StrongPassword123"},
    )
    assert bad_email.status_code == 422


def test_login_sets_httponly_cookie_and_generic_error_on_wrong_password(anon_client):
    anon_client.post(
        "/api/auth/register",
        json={"name": "Maya", "email": "maya@campus.edu", "password": "ValidPassword99"},
    )
    anon_client.post("/api/auth/logout")

    bad = anon_client.post(
        "/api/auth/login",
        json={"email": "maya@campus.edu", "password": "WrongPassword99"},
    )
    assert bad.status_code == 401
    assert bad.json()["detail"] == "Invalid email or password"

    good = anon_client.post(
        "/api/auth/login",
        json={"email": "maya@campus.edu", "password": "ValidPassword99"},
    )
    assert good.status_code == 200
    set_cookie = good.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie


def test_login_rate_limit_triggers_429_after_5_failures(anon_client):
    anon_client.post(
        "/api/auth/register",
        json={"name": "Sam", "email": "sam@campus.edu", "password": "ValidPassword99"},
    )
    anon_client.post("/api/auth/logout")

    for _ in range(5):
        r = anon_client.post(
            "/api/auth/login",
            json={"email": "sam@campus.edu", "password": "WrongPassword"},
        )
        assert r.status_code == 401

    limited = anon_client.post(
        "/api/auth/login",
        json={"email": "sam@campus.edu", "password": "WrongPassword"},
    )
    assert limited.status_code == 429
    assert "retry-after" in {k.lower() for k in limited.headers.keys()}


def test_protected_endpoints_require_session(anon_client):
    assert anon_client.get("/api/auth/me").status_code == 401
    assert anon_client.get("/api/dashboard").status_code == 401
    assert anon_client.get("/api/items").status_code == 401
    assert anon_client.get("/api/notifications").status_code == 401
    assert anon_client.get("/api/matches/1").status_code == 401


def test_csrf_header_required_on_state_changing_requests(app_instance):
    with TestClient(app_instance) as raw_client:
        resp = raw_client.post(
            "/api/auth/register",
            json={"name": "NoCsrf", "email": "nocsrf@campus.edu", "password": "ValidPassword99"},
        )
        assert resp.status_code == 403


def test_logout_invalidates_session(anon_client):
    anon_client.post(
        "/api/auth/register",
        json={"name": "Chris", "email": "chris@campus.edu", "password": "ValidPassword99"},
    )
    assert anon_client.get("/api/auth/me").status_code == 200
    anon_client.post("/api/auth/logout")
    assert anon_client.get("/api/auth/me").status_code == 401


def test_user_cannot_read_other_users_items_matches_or_notifications(make_auth_client):
    owner_client = make_auth_client("Owner", "owner@campus.edu", "OwnerPass123!")
    other_client = make_auth_client("Other", "other@campus.edu", "OtherPass123!")

    lost_resp = owner_client.post(
        "/api/lost",
        data={
            "title": "Black Wallet",
            "description": "Lost black leather wallet near library",
            "location": "Main Library",
            "event_time": "2026-12-06T10:00:00Z",
        },
    )
    lost_id = lost_resp.json()["item"]["id"]

    assert other_client.get(f"/api/items/{lost_id}").status_code == 404
    assert other_client.get(f"/api/matches/{lost_id}").status_code == 404
    assert other_client.get("/api/dashboard").json()["kpis"]["active_reports"] == 0
    assert other_client.get("/api/notifications").json() == []


def test_user_cannot_verify_own_found_item(make_auth_client):
    same_user = make_auth_client("Self", "self@campus.edu", "SelfPass123!")
    same_user.post(
        "/api/lost",
        data={
            "title": "Blue Water Bottle",
            "description": "Lost blue stainless steel bottle at gym",
            "location": "Campus Gym",
            "event_time": "2026-12-06T09:00:00Z",
            "category": "bottle",
        },
    )
    found = same_user.post(
        "/api/found",
        data={
            "title": "Blue Water Bottle",
            "description": "Found blue stainless steel bottle at gym",
            "location": "Campus Gym",
            "event_time": "2026-12-06T10:00:00Z",
            "category": "bottle",
            "hidden_details": "sticker: mountain",
        },
    )
    match_id = found.json()["matches"][0]["id"]
    verify_resp = same_user.post(f"/api/matches/{match_id}/verify/start")
    assert verify_resp.status_code == 403


def test_password_hash_not_plaintext_and_salts_differ():
    h1, s1 = hash_password("MySecretPassword123")
    h2, s2 = hash_password("MySecretPassword123")
    assert h1 != "MySecretPassword123"
    assert s1 != s2
    assert h1 != h2
