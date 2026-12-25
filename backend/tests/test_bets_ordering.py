from datetime import UTC, datetime, timedelta

from conftest import ROLE_IDS


def test_recent_bet_pages_keep_tied_timestamps_in_a_stable_order(as_role, fixture_database):
    start = datetime(2026, 12, 1, tzinfo=UTC)
    rows = fixture_database.rows["bets"]
    # Newest first: positions 48 to 51 share a time, across the 50-row boundary.
    feed_ids = [f"bet-{600 - position:04d}" for position in range(600)]
    added = [
        fixture_database.table("bets").insert({
            "id": feed_ids[position],
            "market_id": "busy-market",
            "user_id": ROLE_IDS["user"],
            "side": "YES",
            "amount": 1,
            "created_at": (start - timedelta(seconds=48 if 48 <= position <= 51 else position)).isoformat(),
        }).execute().data[0]
        for position in reversed(range(600))
    ]
    try:
        client = as_role("anon")

        def ids(query):
            response = client.get(f"/api/markets/busy-market/bets?{query}")
            assert response.status_code == 200
            return [bet["id"] for bet in response.json()]

        assert ids("limit=50") == ids("limit=50") == feed_ids[:50]
        assert ids("limit=50&offset=50") == feed_ids[50:100]
    finally:
        for row in added:
            rows.remove(row)
