"""Unit and integration tests for VerificationAgent and attempt rate-limiting."""

from datetime import datetime, timezone

from app.agents.verification import VerificationAgent
from app.models import Item, WorkflowStatus


def _found_wallet() -> Item:
    return Item(
        id=10,
        type="found",
        title="Brown Leather Wallet",
        description="Found brown leather bifold wallet near Student Union",
        category="wallet",
        attributes={"color": "brown", "brand": "Fossil", "material": "leather", "distinguishing_marks": []},
        hidden_details="ID card inside: Maya Patel; sticker: tiny gold star; PIN note: 4829",
        location="Student Union",
        event_time=datetime(2026, 12, 2, 14, 0, tzinfo=timezone.utc),
        reporter_name="Alex",
        reporter_contact="alex@campus.edu",
        status=WorkflowStatus.REPORTED.value,
    )


def test_question_generation_hides_answers():
    agent = VerificationAgent()
    found = _found_wallet()
    questions = agent.generate_questions(found)

    assert 2 <= len(questions) <= 3
    for q in questions:
        assert "question" in q and q["question"]
        assert "expected_answer" in q and q["expected_answer"]
        assert q["expected_answer"].lower() not in q["question"].lower()


def test_verification_pass_and_fail_fallback():
    agent = VerificationAgent()
    found = _found_wallet()
    questions = agent.fallback_generate_questions(found)

    good_answers = [
        {"question_id": q["id"], "answer": q["expected_answer"]} for q in questions
    ]
    pass_res = agent.fallback_evaluate(questions, good_answers)
    assert pass_res["verified"] is True
    assert pass_res["confidence"] >= 0.9

    bad_answers = [
        {"question_id": q["id"], "answer": "completely wrong guess 9999"} for q in questions
    ]
    fail_res = agent.fallback_evaluate(questions, bad_answers)
    assert fail_res["verified"] is False
    assert fail_res["confidence"] < 0.55


def test_verification_attempt_limit_enforced_via_api(client):
    lost_resp = client.post(
        "/api/lost",
        data={
            "title": "Brown Leather Wallet",
            "description": "Lost brown Fossil leather wallet near Student Union",
            "location": "Student Union",
            "event_time": "2026-12-02T12:00:00Z",
            "reporter_name": "Maya",
            "reporter_contact": "maya@campus.edu",
            "category": "wallet",
        },
    )
    assert lost_resp.status_code == 201

    found_resp = client.post(
        "/api/found",
        data={
            "title": "Brown Leather Wallet",
            "description": "Found brown Fossil leather wallet at Student Union desk",
            "location": "Student Union",
            "event_time": "2026-12-02T13:00:00Z",
            "reporter_name": "Alex",
            "reporter_contact": "alex@campus.edu",
            "category": "wallet",
            "hidden_details": "ID card: Maya Patel; sticker: silver moon; cash: 20",
        },
    )
    assert found_resp.status_code == 201
    match_id = found_resp.json()["matches"][0]["id"]

    start_resp = client.post(f"/api/matches/{match_id}/verify/start")
    assert start_resp.status_code == 200
    questions = start_resp.json()["questions"]
    assert 2 <= len(questions) <= 3
    for q in questions:
        assert "expected_answer" not in q

    wrong_payload = {
        "answers": [{"question_id": q["id"], "answer": "wrong answer 0000"} for q in questions]
    }
    for attempt_num in (1, 2, 3):
        res = client.post(f"/api/matches/{match_id}/verify/answer", json=wrong_payload)
        assert res.status_code == 200
        body = res.json()
        assert body["attempts"] == attempt_num
        assert body["remaining_attempts"] == 3 - attempt_num
        assert body["result"] in ("not_verified", "locked")

    # 4th attempt must be rate-limited
    blocked = client.post(f"/api/matches/{match_id}/verify/answer", json=wrong_payload)
    assert blocked.status_code == 429


def test_verification_gemini_mocked_and_fallback_when_error(monkeypatch):
    agent = VerificationAgent()
    found = _found_wallet()
    questions = agent.fallback_generate_questions(found)

    # Mock Gemini returning a valid evaluation
    monkeypatch.setattr(
        agent.gemini,
        "evaluate_verification_answers",
        lambda questions_with_expected, submitted_answers: {
            "verified": True,
            "confidence": 0.92,
            "reason": "Mocked Gemini verified ownership.",
        },
    )
    res_ai = agent.evaluate_answers(questions, [{"question_id": 1, "answer": "Maya Patel"}])
    assert res_ai["verified"] is True
    assert res_ai["source"] == "gemini"
    assert res_ai["confidence"] == 0.92

    # Mock Gemini returning None (unavailable/error) -> falls back cleanly
    monkeypatch.setattr(agent.gemini, "evaluate_verification_answers", lambda *a, **kw: None)
    good_answers = [{"question_id": q["id"], "answer": q["expected_answer"]} for q in questions]
    res_fb = agent.evaluate_answers(questions, good_answers)
    assert res_fb["verified"] is True
    assert res_fb["source"] == "fallback"
