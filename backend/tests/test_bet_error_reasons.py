"""place_bet refusals map by their machine-readable reason, never by message text.

The SQL side of the contract (the real function raises each reason) is checked in
supabase/tests/bet_error_reasons.sql. These tests pin the HTTP side with the
database stubbed: wording is diagnostic, so the response must follow the reason.
"""

import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from conftest import FakeGateway
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from dependencies import get_current_user, get_supabase_gateway
from rpc_errors import rpc_reason

BETS = "/api/markets/m1/bets"
INTERNAL = {"detail": {"code": "INTERNAL_ERROR", "message": "Failed to place bet."}}

# reason -> (status, error code, safe message, SQL prose the migration raises)
REFUSALS = {
    "bet.invalid_amount": (400, "BET_INVALID_AMOUNT", "Bet amount must be positive.", "Bet amount must be positive"),
    "bet.market_not_found": (404, "NOT_FOUND", "Market or user not found.", "Market not found"),
    "bet.user_not_found": (404, "NOT_FOUND", "Market or user not found.", "User not found"),
    "bet.market_not_binary": (
        400, "MULTICHOICE_DISABLED", "Only binary YES/NO markets are supported.",
        "Only binary YES/NO markets are supported.",
    ),
    "bet.creator_restricted": (
        403, "BET_CREATOR_RESTRICTED", "You cannot bet on a market you created.",
        "Market creators cannot place bets on their own markets",
    ),
    "bet.market_not_open": (409, "MARKET_NOT_OPEN", "Market is not open for betting.", "Market is not open for betting"),
    "bet.market_closed": (409, "MARKET_CLOSE_DATE_PASSED", "Market close date has passed.", "Market has closed"),
    "bet.insufficient_balance": (
        409, "BET_INSUFFICIENT_BALANCE", "Insufficient Tartan Coin balance.", "Insufficient balance",
    ),
}


def refusal(message, details=None, code="P0001"):
    return APIError({"code": code, "message": message, "details": details, "hint": "private hint"})


def reason_error(reason, message="private diagnostic"):
    return refusal(message, f"pheme.reason={reason}")


@pytest.fixture
def bet_api(monkeypatch, sentry_events):
    import main

    database = Mock()
    database.rpc.return_value.execute.return_value = SimpleNamespace(data={"bet_id": "b1", "new_balance": 90})
    monkeypatch.setattr(main.app, "dependency_overrides", {
        get_current_user: lambda: {"id": "u1"},
        get_supabase_gateway: lambda: FakeGateway(database),
    })
    with TestClient(main.app, raise_server_exceptions=False) as client:
        yield SimpleNamespace(client=client, database=database, events=sentry_events)


def place(api, **body):
    return api.client.post(BETS, json={"side": "YES", "amount": 10, **body})


@pytest.mark.parametrize("reworded", [False, True], ids=["sql-prose", "reworded-prose"])
@pytest.mark.parametrize("reason", REFUSALS)
def test_reason_decides_the_response_whatever_the_prose(bet_api, reason, reworded):
    status, code, message, sql_prose = REFUSALS[reason]
    prose = "A completely different diagnostic sentence" if reworded else sql_prose
    bet_api.database.rpc.return_value.execute.side_effect = reason_error(reason, prose)
    response = place(bet_api)
    assert response.status_code == status
    assert response.json() == {"detail": {"code": code, "message": message}}
    assert "private" not in response.text
    # Everything but the binary-only refusal is reported, with the market for context.
    if reason == "bet.market_not_binary":
        assert bet_api.events == []
    else:
        assert len(bet_api.events) == 1
        assert bet_api.events[0]["tags"]["error_code"] == code
        assert bet_api.events[0]["extra"]["market_id"] == "m1"


@pytest.mark.parametrize("error", [
    # The SQL prose of a refusal, but no reason: wording alone never makes a denial.
    refusal("Insufficient balance"),
    refusal("Market has closed", "private details"),
    refusal("Insufficient balance Market has closed", "pheme.reason=not a reason"),
    # A reason on anything but a RAISE EXCEPTION is not trusted.
    refusal("Insufficient balance", "pheme.reason=bet.insufficient_balance", code="XX000"),
    refusal("duplicate key value", "pheme.reason=bet.insufficient_balance", code="23505"),
    # The grammar is exact: surrounding text, case and a missing domain do not match.
    refusal("x", "pheme.reason=bet.insufficient_balance and more"),
    refusal("x", " pheme.reason=bet.insufficient_balance"),
    refusal("x", "pheme.reason=BET.INSUFFICIENT_BALANCE"),
    refusal("x", "pheme.reason=insufficient_balance"),
    refusal("x", "reason=bet.insufficient_balance"),
    refusal("x", ["pheme.reason=bet.insufficient_balance"]),
    # Reasons place_bet does not map: another domain, a new one, and the unreachable invalid side.
    reason_error("claim.already_claimed_today", "Insufficient balance"),
    reason_error("bet.not_yet_released", "Market has closed"),
    reason_error("bet.invalid_side", "Invalid side: must be YES or NO"),
])
def test_anything_without_a_known_reason_stays_internal_and_observable(bet_api, error):
    bet_api.database.rpc.return_value.execute.side_effect = error
    response = place(bet_api)
    assert response.status_code == 500
    assert response.json() == INTERNAL
    assert "private" not in response.text
    assert len(bet_api.events) == 1
    assert bet_api.events[0]["tags"]["error_code"] == "INTERNAL_ERROR"
    assert bet_api.events[0]["extra"]["market_id"] == "m1"


def test_non_database_failures_stay_internal(bet_api):
    bet_api.database.rpc.return_value.execute.side_effect = RuntimeError("Insufficient balance")
    response = place(bet_api)
    assert response.status_code == 500
    assert response.json()["detail"]["code"] == "INTERNAL_ERROR"
    assert "Insufficient" not in response.text
    assert len(bet_api.events) == 1


def test_rpc_reason_reads_only_the_documented_field():
    assert rpc_reason(reason_error("bet.market_closed")) == "bet.market_closed"
    assert rpc_reason(reason_error("a1_b.c_2")) == "a1_b.c_2"
    assert rpc_reason(refusal("Market has closed")) is None
    assert rpc_reason(refusal("Market has closed", "pheme.reason=")) is None
    assert rpc_reason(refusal("pheme.reason=bet.market_closed")) is None
    assert rpc_reason(refusal("x", "pheme.reason=bet.market_closed", code="PGRST116")) is None


@pytest.mark.parametrize("raw", ["NaN", "Infinity", "-Infinity", "1e999", "-1e999", "0", "-0.0", "-5", "1e-999"])
def test_invalid_numeric_amounts_get_a_field_error_without_a_database_call(bet_api, raw):
    # Python's JSON parser accepts NaN and Infinity, and the test client's `json=` refuses to send them.
    response = bet_api.client.post(
        BETS, content=f'{{"side": "YES", "amount": {raw}}}', headers={"content-type": "application/json"},
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_FAILED"
    assert [error["field"] for error in detail["errors"]] == ["body.amount"]
    assert detail["errors"][0]["message"].endswith("Bet amount must be positive")
    assert raw not in response.text
    bet_api.database.rpc.assert_not_called()
    bet_api.database.table.assert_not_called()


@pytest.mark.parametrize("amount", ["nan", "NaN", "inf", "-inf", "Infinity", "0", "-1"])
def test_numeric_strings_for_the_amount_are_checked_the_same_way(bet_api, amount):
    response = place(bet_api, amount=amount)
    assert response.status_code == 422
    assert response.json()["detail"]["errors"][0]["field"] == "body.amount"
    bet_api.database.rpc.assert_not_called()


@pytest.mark.parametrize("amount", [0.01, 0.5, 1, 10.25, 1234567.5])
def test_positive_fractional_amounts_still_reach_the_database_function(bet_api, amount):
    response = place(bet_api, amount=amount)
    assert response.status_code == 201
    assert response.json() == {"bet_id": "b1", "new_balance": 90}
    name, params = bet_api.database.rpc.call_args_list[0].args
    assert name == "place_bet"
    assert params["p_amount"] == amount
    assert json.dumps(params)  # finite, so it serializes as JSON
