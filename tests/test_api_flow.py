"""End-to-end API flow, caching, security, and Gemini-unavailable fallback tests."""

from app.agents.intake import IntakeAgent


def test_health_endpoint(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["database"] == "ok"
    assert data["ai_mode"] == "fallback"
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert resp.headers.get("x-frame-options") == "DENY"


def test_intake_caching_avoids_reanalyzing_unchanged_items(monkeypatch):
    agent = IntakeAgent()
    call_count = {"n": 0}

    def fake_extract(**kwargs):
        call_count["n"] += 1
        return {
            "category": "electronics",
            "color": "black",
            "brand": "Sony",
            "material": "plastic",
            "distinguishing_marks": ["yellow tape on headband"],
            "summary": "Black Sony headphones with yellow tape",
        }

    monkeypatch.setattr(agent.gemini, "extract_item_attributes", fake_extract)

    cat1, attrs1, hash1 = agent.analyze("Sony Headphones", "Black over-ear Sony headphones")
    assert call_count["n"] == 1
    assert cat1 == "electronics"
    assert attrs1["analysis_source"] == "gemini"

    # Re-run with unchanged inputs + cached hash -> should NOT call Gemini again
    cat2, attrs2, hash2 = agent.analyze(
        "Sony Headphones",
        "Black over-ear Sony headphones",
        cached_hash=hash1,
        cached_attributes=attrs1,
    )
    assert call_count["n"] == 1
    assert hash2 == hash1
    assert attrs2 == attrs1


def test_full_end_to_end_workflow_offline(client):
    # 1. Report lost item
    lost_resp = client.post(
        "/api/lost",
        data={
            "title": "Black Sony Headphones",
            "description": "Lost black Sony WH-1000XM5 wireless headphones with a small scratch on the left earcup",
            "location": "Science Building 3rd Floor",
            "event_time": "2026-12-04T09:30:00Z",
            "reporter_name": "Jordan",
            "reporter_contact": "jordan@campus.edu",
        },
    )
    assert lost_resp.status_code == 201
    lost_item = lost_resp.json()["item"]
    assert lost_item["status"] == "REPORTED"
    assert lost_item["category"] == "electronics"
    assert lost_item["attributes"]["analysis_source"] == "fallback"

    # 2. Report matching found item with hidden_details
    found_resp = client.post(
        "/api/found",
        data={
            "title": "Sony Wireless Headphones",
            "description": "Found black Sony wireless headphones near Science Building study area",
            "location": "Science Building",
            "event_time": "2026-12-04T11:00:00Z",
            "reporter_name": "Taylor",
            "reporter_contact": "taylor@campus.edu",
            "hidden_details": "case sticker: space shuttle; charging cable: short orange USB-C",
        },
    )
    assert found_resp.status_code == 201
    found_payload = found_resp.json()
    found_item = found_payload["item"]
    assert "hidden_details" not in found_item
    assert found_item["status"] == "MATCHED"
    assert len(found_payload["matches"]) == 1
    match_id = found_payload["matches"][0]["id"]

    # Confirm hidden_details is never exposed on GET /api/items or GET /api/items/{id}
    items_list = client.get("/api/items?type=found").json()
    assert all("hidden_details" not in it for it in items_list)
    single_item = client.get(f"/api/items/{found_item['id']}").json()
    assert "hidden_details" not in single_item

    # 3. Check matches endpoint and match notifications
    matches_resp = client.get(f"/api/matches/{lost_item['id']}")
    assert matches_resp.status_code == 200
    assert len(matches_resp.json()) == 1
    assert matches_resp.json()[0]["score"] >= 50.0

    notes_lost = client.get("/api/notifications", params={"contact": "jordan@campus.edu"}).json()
    assert len(notes_lost) >= 1
    assert "Potential match found" in notes_lost[0]["message"]

    # 4. Cannot arrange handover before verification
    early_handover = client.post(f"/api/matches/{match_id}/handover")
    assert early_handover.status_code == 400

    # 5. Start verification (only questions returned, no expected_answer)
    start_resp = client.post(f"/api/matches/{match_id}/verify/start")
    assert start_resp.status_code == 200
    start_data = start_resp.json()
    assert start_data["status"] == "VERIFYING"
    questions = start_data["questions"]
    assert len(questions) == 2
    assert all("expected_answer" not in q for q in questions)

    # 6. Submit accurate ownership answers
    answer_resp = client.post(
        f"/api/matches/{match_id}/verify/answer",
        json={
            "answers": [
                {"question_id": questions[0]["id"], "answer": "space shuttle sticker"},
                {"question_id": questions[1]["id"], "answer": "short orange USB-C cable"},
            ]
        },
    )
    assert answer_resp.status_code == 200
    ans_data = answer_resp.json()
    assert ans_data["result"] == "verified"
    assert ans_data["match_status"] == "VERIFIED"
    assert ans_data["confidence"] >= 0.55

    # 7. Complete handover -> RETURNED
    handover_resp = client.post(f"/api/matches/{match_id}/handover")
    assert handover_resp.status_code == 200
    ho = handover_resp.json()
    assert ho["match_status"] == "RETURNED"
    assert ho["lost_status"] == "RETURNED"
    assert ho["found_status"] == "RETURNED"

    # Both owner and finder received handover notification
    notes_after = client.get("/api/notifications", params={"contact": "jordan@campus.edu"}).json()
    assert any("RETURNED" in n["message"] for n in notes_after)
    notes_finder = client.get("/api/notifications", params={"contact": "taylor@campus.edu"}).json()
    assert any("RETURNED" in n["message"] for n in notes_finder)


def test_spa_served_and_item_filters(client):
    home = client.get("/")
    assert home.status_code == 200
    assert "FindIt" in home.text
    assert 'href="#main-content"' in home.text
    csp = home.headers.get("content-security-policy", "")
    assert "default-src 'self'" in csp
    assert "script-src 'self'" in csp

    for asset in (
        "/static/styles.css",
        "/static/js/api.js",
        "/static/js/state.js",
        "/static/js/render.js",
        "/static/js/app.js",
    ):
        assert client.get(asset).status_code == 200

    client.post(
        "/api/lost",
        data={
            "title": "Blue HydroFlask Bottle",
            "description": "Lost blue HydroFlask insulated water bottle at gym",
            "location": "Campus Gym",
            "event_time": "2026-12-05T08:00:00Z",
            "reporter_name": "Pat",
            "reporter_contact": "pat@campus.edu",
        },
    )
    filtered = client.get("/api/items", params={"type": "lost", "category": "bottle", "q": "HydroFlask"})
    assert filtered.status_code == 200
    assert len(filtered.json()) == 1
    assert filtered.json()[0]["title"] == "Blue HydroFlask Bottle"


def test_dashboard_endpoint_kpis_and_no_hidden_details(client):
    client.post(
        "/api/lost",
        data={
            "title": "Silver MacBook Charger",
            "description": "Lost Apple USB-C laptop charger near library",
            "location": "Main Library",
            "event_time": "2026-12-06T09:00:00Z",
            "reporter_name": "Sam",
            "reporter_contact": "sam@campus.edu",
            "category": "electronics",
        },
    )
    client.post(
        "/api/found",
        data={
            "title": "Apple USB-C Charger",
            "description": "Found white Apple MacBook charger at Main Library",
            "location": "Main Library",
            "event_time": "2026-12-06T10:00:00Z",
            "reporter_name": "Lee",
            "reporter_contact": "lee@campus.edu",
            "category": "electronics",
            "hidden_details": "initials: S.K. written on plug",
        },
    )

    dash_owner = client.get("/api/dashboard", params={"contact": "sam@campus.edu"})
    assert dash_owner.status_code == 200
    data = dash_owner.json()
    assert data["kpis"]["active_reports"] == 1
    assert data["kpis"]["matches_found"] == 1
    assert data["kpis"]["ready_for_handover"] == 0
    assert data["kpis"]["items_reunited"] == 0
    assert data["unread_count"] >= 1
    assert all("hidden_details" not in r for r in data["reports"])

    dash_finder = client.get("/api/dashboard", params={"contact": "lee@campus.edu"})
    assert dash_finder.status_code == 200
    assert all("hidden_details" not in r for r in dash_finder.json()["reports"])

