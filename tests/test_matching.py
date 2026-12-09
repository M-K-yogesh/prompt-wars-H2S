"""Unit tests for MatchingAgent scoring, isolated factors, and edge cases."""

from datetime import datetime, timedelta, timezone

from app.agents.matching import MatchingAgent
from app.models import Item, WorkflowStatus


def _make_item(
    item_id: int,
    item_type: str = "lost",
    title: str = "Black Apple AirPods Pro",
    description: str = "Lost black Apple AirPods Pro wireless earbuds in charging case",
    category: str = "electronics",
    attributes: dict | None = None,
    location: str = "Main Library 2nd Floor",
    event_time: datetime | None = None,
    status: str = WorkflowStatus.REPORTED.value,
) -> Item:
    return Item(
        id=item_id,
        type=item_type,
        title=title,
        description=description,
        category=category,
        attributes=attributes
        if attributes is not None
        else {
            "color": "black",
            "brand": "Apple",
            "material": "plastic",
            "distinguishing_marks": ["scratch on hinge"],
            "summary": description,
        },
        location=location,
        event_time=event_time or datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc),
        reporter_name="Tester",
        reporter_contact="tester@campus.edu",
        status=status,
    )


def test_strong_match_scores_high_and_passes_threshold():
    agent = MatchingAgent(threshold=50.0, time_window_hours=336)
    base_time = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    lost = _make_item(1, "lost", event_time=base_time)
    found = _make_item(
        2,
        "found",
        title="Black AirPods Pro Case",
        description="Found black Apple AirPods Pro earbuds case near study desks",
        location="Main Library",
        event_time=base_time + timedelta(hours=1),
    )

    matches = agent.find_matches_for_item(lost, [found])
    assert len(matches) == 1
    result = matches[0]
    assert result.score >= 85.0
    assert set(result.breakdown.keys()) == {"category", "attributes", "text", "location", "time"}
    total_pts = sum(v["weighted_points"] for v in result.breakdown.values())
    assert abs(total_pts - result.score) < 0.05


def test_weak_match_below_threshold_is_filtered_out():
    agent = MatchingAgent(threshold=50.0, time_window_hours=336)
    base_time = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    lost = _make_item(1, "lost", category="electronics", event_time=base_time)
    found = _make_item(
        2,
        "found",
        title="Red Canvas Backpack",
        description="Found a red canvas backpack at the gym",
        category="bag",
        attributes={"color": "red", "brand": "Nike", "material": "canvas", "distinguishing_marks": []},
        location="Sports Complex",
        event_time=base_time + timedelta(days=5),
    )

    assert agent.find_matches_for_item(lost, [found]) == []


def test_isolated_category_factor():
    agent = MatchingAgent()
    lost = _make_item(1, "lost", category="wallet")
    same_cat = _make_item(2, "found", category="wallet")
    diff_cat = _make_item(3, "found", category="clothing")

    s_same = agent.score_pair(lost, same_cat)
    s_diff = agent.score_pair(lost, diff_cat)
    assert s_same.breakdown["category"]["weighted_points"] == 25.0
    assert s_diff.breakdown["category"]["weighted_points"] == 0.0
    assert round(s_same.score - s_diff.score, 2) == 25.0


def test_isolated_attributes_factor():
    agent = MatchingAgent()
    lost = _make_item(
        1,
        "lost",
        attributes={"color": "blue", "brand": "Sony", "material": "metal", "distinguishing_marks": ["dent"]},
    )
    match_attr = _make_item(
        2,
        "found",
        attributes={"color": "blue", "brand": "Sony", "material": "metal", "distinguishing_marks": ["dent"]},
    )
    mismatch_attr = _make_item(
        3,
        "found",
        attributes={"color": "red", "brand": "Apple", "material": "leather", "distinguishing_marks": ["sticker"]},
    )

    s_match = agent.score_pair(lost, match_attr)
    s_mismatch = agent.score_pair(lost, mismatch_attr)
    assert s_match.breakdown["attributes"]["weighted_points"] == 25.0
    assert s_mismatch.breakdown["attributes"]["weighted_points"] == 0.0
    assert round(s_match.score - s_mismatch.score, 2) == 25.0


def test_isolated_text_factor():
    agent = MatchingAgent()
    lost = _make_item(
        1,
        "lost",
        title="Stainless Steel HydroFlask",
        description="Blue insulated water bottle with mountain sticker on cap",
    )
    similar_text = _make_item(
        2,
        "found",
        title="HydroFlask Water Bottle",
        description="Insulated stainless steel bottle with mountain sticker",
    )
    unrelated_text = _make_item(
        3,
        "found",
        title="Car Key Fob",
        description="Silver Honda remote key on campus shuttle",
    )

    s_sim = agent.score_pair(lost, similar_text)
    s_unrel = agent.score_pair(lost, unrelated_text)
    assert s_sim.breakdown["text"]["weighted_points"] > 12.0
    assert s_unrel.breakdown["text"]["weighted_points"] < 3.0


def test_location_proximity_text_and_coordinates():
    agent = MatchingAgent()
    lost_text = _make_item(1, "lost", location="Engineering Building Room 204")
    near_text = _make_item(2, "found", location="Engineering Building Lobby")
    far_text = _make_item(3, "found", location="West Dormitory Cafeteria")

    assert agent.score_pair(lost_text, near_text).breakdown["location"]["weighted_points"] >= 7.0
    assert agent.score_pair(lost_text, far_text).breakdown["location"]["weighted_points"] == 0.0

    # Coordinate Haversine proximity test (~30m apart vs ~12km apart)
    lost_geo = _make_item(4, "lost", location="37.42750, -122.16970")
    near_geo = _make_item(5, "found", location="37.42770, -122.16960")
    far_geo = _make_item(6, "found", location="37.53000, -122.25000")

    assert agent.score_pair(lost_geo, near_geo).breakdown["location"]["weighted_points"] == 15.0
    assert agent.score_pair(lost_geo, far_geo).breakdown["location"]["weighted_points"] == 0.0


def test_time_proximity_edge_cases():
    agent = MatchingAgent(threshold=50.0, time_window_hours=336)
    base = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    lost = _make_item(1, "lost", event_time=base)

    found_1h_after = _make_item(2, "found", event_time=base + timedelta(hours=1))
    found_2h_before = _make_item(3, "found", event_time=base - timedelta(hours=2))
    found_24h_before = _make_item(4, "found", event_time=base - timedelta(hours=24))
    found_outside_window = _make_item(5, "found", event_time=base + timedelta(hours=400))

    assert agent.score_pair(lost, found_1h_after).breakdown["time"]["weighted_points"] == 15.0
    assert 0.0 < agent.score_pair(lost, found_2h_before).breakdown["time"]["weighted_points"] < 15.0
    assert agent.passes_prefilter(lost, found_2h_before) is True

    assert agent.passes_prefilter(lost, found_24h_before) is False
    assert agent.score_pair(lost, found_24h_before).breakdown["time"]["weighted_points"] == 0.0

    assert agent.passes_prefilter(lost, found_outside_window) is False
    assert agent.score_pair(lost, found_outside_window).breakdown["time"]["weighted_points"] == 0.0
