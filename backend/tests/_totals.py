"""In-memory stand-ins for the SQL totals and ranking fields (#227).

``rows`` maps a table name to its rows. supabase/tests/complete_totals.sql
checks the real functions; these keep HTTP tests on the same results.
"""

from collections import Counter


def market_tallies(rows, market_ids):
    def votes(table, market_id):
        count = Counter(row["selected_outcome"] for row in rows.get(table, ()) if row["market_id"] == market_id)
        return {"yes": count["YES"], "no": count["NO"]}

    return {
        market_id: {
            "community_votes": votes("community_votes", market_id),
            "dispute_votes": votes("resolution_votes", market_id),
            "bettor_count": len({bet["user_id"] for bet in rows.get("bets", ()) if bet["market_id"] == market_id}),
        }
        for market_id in market_ids
    }


def caller_vote_tallies(rows, market_id, user_id):
    """``user_id`` stands in for auth.uid(); None is a guest."""
    tallies = market_tallies(rows, [market_id])[market_id]

    def with_vote(kind, table):
        own = [row["selected_outcome"] for row in rows.get(table, ())
               if row["market_id"] == market_id and user_id and row["voter_id"] == user_id]
        return {**tallies[kind], "vote": max(own, default=None)}

    return {
        "community_votes": with_vote("community_votes", "community_votes"),
        "dispute_votes": with_vote("dispute_votes", "resolution_votes"),
    }


def market_participants(rows, market_id):
    creators = {market["creator_id"] for market in rows["markets"] if market["id"] == market_id}
    return sorted(creators | {bet["user_id"] for bet in rows["bets"] if bet["market_id"] == market_id})


def admin_platform_stats(rows):
    status = {market["id"]: market["status"] for market in rows["markets"]}
    placements = [row for row in rows["transactions"] if row["transaction_type"] == "bet_placement"]
    active = {"open", "closed", "pending_resolution", "disputed", "admin_review"}
    return {
        "total_users": len(rows["profiles"]),
        "users_by_role": Counter(profile["role"] for profile in rows["profiles"]),
        "total_markets": len(rows["markets"]),
        "markets_by_status": Counter(status.values()),
        "total_tartan_coins_traded": sum(abs(row["amount"]) for row in placements),
        "total_active_bets": sum(status.get(bet["market_id"]) in active for bet in rows["bets"]),
    }


def ranking_fields(rows, market):
    """The computed fields a markets query can filter and sort by."""
    binary = market.get("yes_pool_total", 0) + market.get("no_pool_total", 0)
    options = sum(o.get("pool_total", 0) for o in rows["market_options"] if o["market_id"] == market["id"])
    return {"yes_no_pool": binary, "staked_pool": options if market.get("market_type") == "multichoice" else binary}
