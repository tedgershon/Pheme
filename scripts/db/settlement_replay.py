"""Replay the settlement model's witness with real SQL on the harness database.

scripts/formal/settlement_trace.json is a behavior of
scripts/formal/settlement_model.py, checked by scripts/formal/check_settlement.py.
Each step calls the SQL function its model action stands for. A caller that
holds a transaction in the model holds one here, in its own psql session, so
a lock wait is a real PostgreSQL lock wait. After every step the committed
market, bets, ledger rows and wallets must be the model's, with amounts
computed from the fixture stakes.
"""

from __future__ import annotations

import json
import time
from contextlib import contextmanager
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from pathlib import Path
from subprocess import TimeoutExpired

ROOT = Path(__file__).resolve().parents[2]
TRACE = ROOT / "scripts/formal/settlement_trace.json"

MARKET = "91000000-0000-0000-0000-000000000219"
CREATOR = "90000000-0000-0000-0000-000000000001"
USERS = {"u1": "90000000-0000-0000-0000-000000000002", "u2": "90000000-0000-0000-0000-000000000003"}
# The admin account each admin decision (a1, a2) and the backroll (b) acts as.
ACTING_ADMIN = {"a1": "90000000-0000-0000-0000-000000000004", "a2": "90000000-0000-0000-0000-000000000006",
                "b": "90000000-0000-0000-0000-000000000004"}
FILER = "90000000-0000-0000-0000-000000000005"
# Neither the creator nor a bettor, so they may vote on both tracks.
VOTERS = ("90000000-0000-0000-0000-000000000004", "90000000-0000-0000-0000-000000000005",
          "90000000-0000-0000-0000-000000000006")
STAKE = {"s1": Decimal(100), "s2": Decimal(25), "s3": Decimal(50)}
CENT = Decimal("0.01")
SQL_TYPE = {"payout": "payout", "stake_refund": "payout", "backroll_refund": "payout",
            "ambiguous_refund": "refund", "vote_reward": "resolution_vote_reward"}


class Session:
    """One caller's psql session, kept open so its transaction can span steps."""

    def __init__(self, name, start, psql):
        self.name = f"settlement-replay-{name}"
        self.psql = psql
        self.process = start()

    def connect(self):
        self.send(f"SET application_name = '{self.name}';")
        self.wait("connect", lambda row: row and row[0] == "idle")

    def send(self, sql):
        self.process.stdin.write(sql + "\n")
        self.process.stdin.flush()

    def activity(self):
        row = self.psql(f"""SELECT state, coalesce(wait_event_type, ''), query FROM pg_stat_activity
                            WHERE application_name = '{self.name}'""")
        return row.split("|", 2) if row else None

    def wait_for_lock(self, marker):
        """The statement tagged ``marker`` is blocked on a row lock."""
        return self.wait("wait for the market lock",
                         lambda r: r and marker in r[2] and (r[0], r[1]) == ("active", "Lock"))

    def wait_until_done(self, marker):
        """The statement tagged ``marker`` finished, inside its open transaction."""
        row = self.wait("finish its statement",
                        lambda r: r and marker in r[2] and r[0].startswith("idle in transaction"))
        return row[0] == "idle in transaction (aborted)"

    def wait(self, what, done, timeout=30):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise AssertionError(f"{self.name} exited while waiting to {what}: {self.process.stderr.read()}")
            row = self.activity()
            if done(row):
                return row
            time.sleep(0.05)
        raise AssertionError(f"{self.name} did not {what} within {timeout} s: {row}")

    def close(self):
        try:
            out, err = self.process.communicate(timeout=30)
        except TimeoutExpired:
            self.process.kill()
            self.process.communicate(timeout=5)
            raise
        if self.process.returncode:
            raise RuntimeError(f"{self.name} exited with {self.process.returncode}: {err}")
        return out, err


@contextmanager
def replay_sessions(psql, start):
    sessions = {}
    outputs = {}

    def open_session(name):
        if name not in sessions:
            # Register the process before the first I/O so a failed probe still closes it.
            session = sessions[name] = Session(name, start, psql)
            session.connect()
        return sessions[name]

    def close_sessions():
        errors = []
        for name, session in sessions.items():
            try:
                outputs[name] = session.close()
            except Exception as exc:  # noqa: BLE001 - close the remaining sessions before reporting failures
                errors.append(exc)
        return errors

    try:
        yield open_session, sessions, outputs
    except BaseException as original:
        try:
            if sessions:
                psql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                     "WHERE application_name LIKE 'settlement-replay-%'", timeout=10)
        except Exception as exc:  # noqa: BLE001 - keep the original replay failure
            original.add_note(f"Could not terminate replay database sessions: {exc}")
        finally:
            for exc in close_sessions():
                original.add_note(f"Could not close a replay session: {exc}")
        raise
    else:
        if errors := close_sessions():
            raise ExceptionGroup("Could not close replay sessions", errors)


def quoted(value):
    return "NULL" if value is None else "'" + str(value).replace("'", "''") + "'"


def statement(number, actor, call, cutoffs):
    function, *args = call
    if function == "finalize_resolution":
        sql = f"finalize_resolution({quoted(MARKET)}, {quoted(args[0])})"
    elif function == "escalate_to_admin_review":
        sql = f"escalate_to_admin_review({quoted(MARKET)})"
    elif function == "admin_resolve_market":
        sql = f"admin_resolve_market({quoted(MARKET)}, {quoted(args[0])}, {quoted(ACTING_ADMIN[actor])})"
    elif function == "admin_backroll_market":
        late, close = args
        sql = (f"admin_backroll_market({quoted(MARKET)}, {quoted(ACTING_ADMIN[actor])}, "
               f"{quoted(cutoffs[tuple(late)])}::timestamptz, {str(close).lower()})")
    else:
        raise AssertionError(f"The replay has no SQL for {function}; extend scripts/db/settlement_replay.py.")
    return f"SELECT 'step-{number}:' || {sql}::text;"


def expected_rows(trace, market):
    """The ledger rows the model's credits stand for, with amounts from the fixture stakes."""
    live = market["bets"]
    side = {s: trace["bets"][s]["side"] for s in trace["bets"]}
    owner = {s: USERS[trace["bets"][s]["user"]] for s in trace["bets"]}
    total = sum(STAKE[s] for s in live)
    winning = sum(STAKE[s] for s in live if side[s] == market["resolved_outcome"])
    rows = []
    for credit in market["credits"]:
        kind, covers = credit["kind"], credit["covers"]
        if kind == "vote_reward":
            assert credit["user"] == "voters" and covers == ["voters"], credit
            winners = trace["voters"][market["resolved_outcome"]]
            each = (total * Decimal("0.04") / len(winners)).quantize(CENT, ROUND_HALF_UP)
            rows += [(SQL_TYPE[kind], voter, each) for voter in winners]
            continue
        recipient = USERS[credit["user"]]
        assert covers and all(owner[s] == recipient for s in covers), (
            f"Credit recipient does not own the covered stakes: {credit}")
        stake = sum(STAKE[s] for s in covers)
        if kind == "payout":
            amount = (stake * (total / winning)).quantize(CENT, ROUND_DOWN)
        else:
            amount = stake
        rows.append((SQL_TYPE[kind], recipient, amount))
    return rows


def verify(psql, read_sql, start_session):
    trace = json.loads(TRACE.read_text(encoding="utf-8"))
    trace["voters"] = {}
    # The caller owns the fixed disposable database; these rows never reach hosted DBs.
    psql(read_sql("supabase/tests/governance_fixture.sql").replace("BEGIN;", "", 1))
    psql(f"UPDATE profiles SET role = 'admin' WHERE id = {quoted(ACTING_ADMIN['a2'])}")
    psql(f"""INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria,
                                  status, market_type)
             VALUES ({quoted(MARKET)}, 'Settlement replay', 'Fixture', {quoted(CREATOR)},
                     now() + interval '1 day', 'Fixture', 'open', 'binary')""")
    start_balance = {u: Decimal(psql(f"SELECT tartan_coin_balance FROM profiles WHERE id = {quoted(u)}"))
                     for u in (*USERS.values(), *VOTERS)}
    for stake in sorted(trace["bets"]):
        bet = trace["bets"][stake]
        psql(f"SELECT place_bet({quoted(USERS[bet['user']])}, {quoted(MARKET)}, "
             f"{quoted(bet['side'])}, {STAKE[stake]})")
    # The model starts after betting closed; bets are created in stake order.
    psql(f"UPDATE markets SET status = 'closed' WHERE id = {quoted(MARKET)}")
    created = psql(f"SELECT created_at FROM bets WHERE market_id = {quoted(MARKET)} ORDER BY created_at").splitlines()
    order = sorted(trace["bets"])
    # A backroll cancels the bets created after its cutoff.
    cutoffs = {tuple(order[i:]): created[i - 1] for i in range(1, len(order))}
    cutoffs[tuple(order)] = psql(f"SELECT {quoted(created[0])}::timestamptz - interval '1 microsecond'")

    calls = {}

    def committed():
        row = psql(f"""
            SELECT json_build_object(
                'status', m.status,
                'proposed_outcome', m.proposed_outcome,
                'deadline_passed', CASE
                    WHEN m.status = 'disputed' THEN d.voting_deadline <= clock_timestamp()
                    WHEN m.proposed_outcome IS NOT NULL THEN m.dispute_deadline <= clock_timestamp()
                    ELSE m.resolution_window_end <= clock_timestamp() END,
                'resolved_outcome', m.resolved_outcome,
                'resolved_automatically', m.resolved_automatically,
                'bets', (SELECT coalesce(json_agg(amount ORDER BY created_at), '[]') FROM bets
                         WHERE market_id = m.id),
                'rows', (SELECT coalesce(json_agg(json_build_array(transaction_type, user_id, amount)
                                         ORDER BY created_at, id), '[]')
                         FROM transactions WHERE market_id = m.id AND transaction_type <> 'bet_placement'),
                'balances', (SELECT json_object_agg(id, tartan_coin_balance) FROM profiles
                             WHERE id IN ({', '.join(map(quoted, start_balance))})))
            FROM markets m LEFT JOIN disputes d ON d.market_id = m.id WHERE m.id = {quoted(MARKET)}""")
        return json.loads(row, parse_float=Decimal)

    def check_market(number, market):
        actual = committed()
        where = f"step {number}"
        for field in ("status", "proposed_outcome", "resolved_outcome", "resolved_automatically"):
            assert actual[field] == market[field], f"{where}: {field} is {actual[field]!r}, model {market[field]!r}"
        if market["status"] in ("pending_resolution", "disputed"):
            assert actual["deadline_passed"] == market["deadline_passed"], f"{where}: deadline {actual}, model {market}"
        bets = sorted(map(Decimal, actual["bets"]))
        assert bets == sorted(STAKE[s] for s in market["bets"]), f"{where}: bets {bets}, model {market['bets']}"
        expected = sorted(expected_rows(trace, market))
        rows = sorted((kind, user, Decimal(amount)) for kind, user, amount in actual["rows"])
        assert rows == expected, f"{where}: ledger rows {rows}, model {expected}"
        placed = {u: sum((STAKE[s] for s, b in trace["bets"].items() if USERS[b["user"]] == u), Decimal(0))
                  for u in start_balance}
        for user, before in start_balance.items():
            credited = sum((amount for _, u, amount in expected if u == user), Decimal(0))
            balance = Decimal(actual["balances"][user])
            assert balance == before - placed[user] + credited, (
                f"{where}: {user} balance {balance}, model {before - placed[user] + credited}")

    def check_sessions(number, step, sessions):
        for name, session in sessions.items():
            pc = step["sessions"].get(name, "idle")
            state, wait_type, _ = session.activity()
            if pc == "waiting" and step["lock"] is None:
                # The holder just committed. PostgreSQL hands the row lock to the
                # waiter at once; the model takes the next step to do the same.
                assert (state, wait_type) == ("active", "Lock") or state.startswith("idle in transaction"), (
                    number, name, state, wait_type)
            elif pc == "waiting":
                assert state == "active" and wait_type == "Lock", (number, name, state, wait_type)
            elif pc == "locked":
                assert state.startswith("idle in transaction"), (number, name, state)
            else:
                assert state == "idle", (number, name, pc, state)

    check_market(0, trace["start"])
    with replay_sessions(psql, start_session) as (open_session, sessions, outputs):
        for step in trace["steps"]:
            number, actor, action, call = step["number"], step["actor"], step["action"], step["call"]
            if action == "propose_resolution":
                psql(f"SELECT propose_resolution({quoted(MARKET)}, {quoted(call[0])}, {quoted(CREATOR)})")
            elif action == "start_community_resolution":
                # The route's guarded update (backend/routers/markets.py).
                psql(f"""UPDATE markets SET status = 'pending_resolution', proposed_outcome = NULL,
                         admin_proposer_id = NULL, admin_proposer_name = NULL, proposal_evidence = NULL,
                         proposed_at = NULL, dispute_deadline = NULL,
                         resolution_window_end = now() + interval '24 hours'
                         WHERE id = {quoted(MARKET)} AND status = 'closed'""")
            elif action == "file_dispute":
                psql(f"SELECT file_dispute({quoted(MARKET)}, {quoted(FILER)}, 'Replay concern')")
            elif action == "dispute_window_ends":
                psql(f"UPDATE markets SET dispute_deadline = clock_timestamp() - interval '1 second' "
                     f"WHERE id = {quoted(MARKET)}")
            elif action == "vote_window_ends":
                # Setup writes: the votes the model's tally stands for, then the deadline passes.
                track, tally = step["detail"].split(" vote: ")
                ballots = {"YES": ("YES", "YES", "NO"), "NO": ("NO", "NO", "YES"),
                           "INCONCLUSIVE": ("YES", "NO")}[tally]
                if tally != "INCONCLUSIVE":
                    trace["voters"][tally] = [v for v, b in zip(VOTERS, ballots) if b == tally]
                if track == "community":
                    psql(f"DELETE FROM community_votes WHERE market_id = {quoted(MARKET)}")
                    for voter, ballot in zip(VOTERS, ballots):
                        psql(f"INSERT INTO community_votes (market_id, voter_id, selected_outcome) "
                             f"VALUES ({quoted(MARKET)}, {quoted(voter)}, {quoted(ballot)})")
                    psql(f"UPDATE markets SET resolution_window_end = clock_timestamp() - interval '1 second' "
                         f"WHERE id = {quoted(MARKET)}")
                else:
                    psql(f"DELETE FROM resolution_votes WHERE market_id = {quoted(MARKET)}")
                    for voter, ballot in zip(VOTERS, ballots):
                        psql(f"INSERT INTO resolution_votes (dispute_id, market_id, voter_id, selected_outcome) "
                             f"SELECT id, market_id, {quoted(voter)}, {quoted(ballot)} FROM disputes "
                             f"WHERE market_id = {quoted(MARKET)}")
                    psql(f"UPDATE disputes SET voting_deadline = clock_timestamp() - interval '1 second' "
                         f"WHERE market_id = {quoted(MARKET)}")
            elif action == "read":
                # normalize_market_state reads the committed row; check_market below
                # confirms it is the row the model's request planned from.
                pass
            elif action == "call":
                session = open_session(actor)
                sql = statement(number, actor, call, cutoffs)
                calls.setdefault(actor, []).append((number, step))
                session.send("BEGIN;")
                session.send(sql)
                if step["result"] is None:
                    session.wait_for_lock(f"'step-{number}:'")
                else:
                    failed = session.wait_until_done(f"'step-{number}:'")
                    assert failed == bool(step["result"]["error"]), (number, step["result"])
            elif action == "acquire":
                session = sessions[actor]
                failed = session.wait_until_done(f"'step-{calls[actor][-1][0]}:'")
                assert failed == bool(step["result"]["error"]), (number, step["result"])
                calls[actor][-1] = (calls[actor][-1][0], step)
            elif action == "commit":
                session = sessions[actor]
                session.send("COMMIT;")
                session.wait("commit", lambda r: r and r[0] == "idle")
            else:
                raise AssertionError(f"The replay has no SQL for {action}; extend scripts/db/settlement_replay.py.")
            check_market(number, step["market"])
            check_sessions(number, step, sessions)

    # Each call returned what the model said: its outcome, or the SQL function's exception.
    for actor, made in calls.items():
        out, err = outputs[actor]
        results = dict(line.split(":", 1) for line in out.splitlines() if line.startswith("step-"))
        errors = [line for line in err.splitlines() if "ERROR:" in line]
        for number, step in made:
            expected = step["result"]
            if expected["error"]:
                message = errors.pop(0)
                assert expected["error"] in message, (number, message, expected)
            else:
                returned = json.loads(results[f"step-{number}"])
                assert returned.get("outcome") == expected["outcome"], (number, returned, expected)
        assert not errors, (actor, errors)

    psql("""
        DELETE FROM resolution_votes WHERE market_id::text LIKE '91000000-%';
        DELETE FROM dispute_submissions WHERE market_id::text LIKE '91000000-%';
        DELETE FROM disputes WHERE market_id::text LIKE '91000000-%';
        DELETE FROM community_votes WHERE market_id::text LIKE '91000000-%';
        DELETE FROM bets WHERE market_id::text LIKE '91000000-%';
        DELETE FROM market_options WHERE market_id::text LIKE '91000000-%';
        DELETE FROM transactions WHERE user_id::text LIKE '90000000-%';
        DELETE FROM markets WHERE id::text LIKE '91000000-%';
        DELETE FROM auth.users WHERE id::text LIKE '90000000-%';
    """)
    print(f"  settlement model trace replayed: {len(trace['steps'])} steps matched in PostgreSQL", flush=True)
