"""Rewards track headings stay fixed while tier names come from the catalog."""

import pytest
from conftest import ROLE_IDS

CMU_TIERS = {
    "steel_baron": ["Mill Apprentice", "Steelworker", "Mill Foreman", "Mill Owner", "Andrew Carnegie"],
    "oracle": ["Lucky Guess", "Sharp Eye", "Fortune Teller", "Clairvoyant", "Kenneth C. Griffin"],
    "architect": ["Market Maker", "Fence Painter", "Booth Builder", "Trend Setter", "Market Maven"],
    "degen": ["Casual Better", "Regular", "Enthusiast", "Addicted", "Degen"],
    "whale": ["Small Fish", "Koi", "Dolphin", "Orca", "Donner Whale"],
}
HEADINGS = ["Steel Baron", "Oracle", "Architect", "Degen", "Whale"]


@pytest.fixture
def catalog(fixture_database, monkeypatch):
    """The renamed catalog, listed highest tier first, and an earned Architect tier 3."""
    definitions = [
        {
            "id": f"{track}-{tier}",
            "track": track,
            "tier": tier,
            "name": name,
            "description": f"Tier {tier}",
            "threshold": tier * 10,
            "color": "#0d9488",
        }
        for track, names in CMU_TIERS.items()
        for tier, name in reversed(list(enumerate(names, start=1)))
    ]
    booth = next(d for d in definitions if d["id"] == "architect-3")
    earned = {
        "id": "earned-architect",
        "user_id": ROLE_IDS["user"],
        "badge_id": booth["id"],
        "track": "architect",
        "tier": 3,
        "earned_at": "2026-11-30T00:00:00+00:00",
        "badge_definitions": booth,
    }
    monkeypatch.setitem(fixture_database.rows, "badge_definitions", definitions)
    monkeypatch.setitem(fixture_database.rows, "user_badges", [earned])
    monkeypatch.setitem(fixture_database.rpc_handlers, "check_and_award_badges", lambda _db, _p: [])
    monkeypatch.setitem(
        fixture_database.rpc_handlers,
        "get_user_badge_stats",
        lambda _db, _p: [{"steel_baron": 1000, "oracle": 0, "architect": 30, "degen": 0, "whale": 0}],
    )


def test_rewards_keep_track_headings_and_list_tiers_in_order(as_role, catalog):
    response = as_role("user").get("/api/rewards")

    assert response.status_code == 200
    tracks = response.json()["tracks"]
    assert [t["track_display_name"] for t in tracks] == HEADINGS
    assert {t["track"]: [tier["name"] for tier in t["tiers"]] for t in tracks} == CMU_TIERS


def test_an_earned_badge_shows_its_tier_name(as_role, catalog):
    body = as_role("user").get("/api/rewards").json()

    architect = next(t for t in body["tracks"] if t["track"] == "architect")
    assert architect["track_display_name"] == "Architect"
    assert architect["current_tier"] == 3
    assert architect["tiers"][2]["name"] == "Booth Builder"
    assert [b["badge_definitions"]["name"] for b in body["badges"]] == ["Booth Builder"]


def test_track_descriptions_use_current_copy(as_role, catalog):
    tracks = as_role("user").get("/api/rewards").json()["tracks"]

    descriptions = {t["track"]: t["track_description"] for t in tracks}
    assert descriptions["steel_baron"] == "Grow your Tartan Coin balance and climb the ranks of the steel empire"
    assert descriptions["whale"] == "Make waves by placing massive single bets on markets"
    for track in tracks:
        tier_five = CMU_TIERS[track["track"]][4]
        retired = {"Steel Baron", "Oracle", "Architect", "Whale", "Shark", "Question Crafter"}
        assert not any(f"to {name}" in track["track_description"] for name in retired - {tier_five})
