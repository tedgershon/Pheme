"""Bounded model of binary-market settlement under retries and competing requests.

One binary market starts `closed` with its bets placed. The model explores every
order of the steps below and checks the properties at the end of this file in
every reachable state. Each action names the code it stands for; error texts are
the SQL functions' own exception messages, so the PostgreSQL replay can compare
them. Read .claude/skills/verify-settlement/SKILL.md for the bounds, the
assumptions and what the model leaves out.

Transactions. Every modeled SQL function starts by locking the market row
(`SELECT ... FOR UPDATE`) and does all of its modeled reads and writes while
holding it, so a call is three steps: `call` (the statement reaches PostgreSQL and
either takes the lock or waits), `acquire` (a waiting call gets the lock) and
`commit`. The function body is evaluated when the lock is taken, on the state
committed at that moment, and its writes become visible at `commit`. A broken
variant without the lock evaluates the body at `call` and commits it later.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterator
from typing import NamedTuple

YES, NO, AMBIGUOUS = "YES", "NO", "AMBIGUOUS"
# Fewer than 3 votes, or a tie: the vote reached no decision.
INCONCLUSIVE = "INCONCLUSIVE"

CLOSED = "closed"
PENDING = "pending_resolution"
DISPUTED = "disputed"
ADMIN_REVIEW = "admin_review"
RESOLVED = "resolved"

# Bets rows in created_at order. A backroll cancels a suffix of this order.
STAKES = ("s1", "s2", "s3")
OWNER = {"s1": "u1", "s2": "u1", "s3": "u2"}
# u1 holds stakes on both sides in "mixed"; NO has no winning pool in "all-YES".
STAKE_SIDES = {
    "mixed": {"s1": YES, "s2": NO, "s3": NO},
    "all-YES": {"s1": YES, "s2": YES, "s3": YES},
}
# The winning community voters' rewards are posted together by one loop in
# private.distribute_voter_rewards, so they form one entitlement.
VOTERS = "voters"
ENTITLEMENTS = (*STAKES, VOTERS)

# Concurrent API requests that run normalize_market_state for this market
# (market reads, queues, dispute filing, community start).
DISPATCHERS = ("d1", "d2")
# POST /api/admin/markets/{id}/resolve. A second request by the same admin
# behaves like a request by the other one: the per-admin guards are not modeled.
ADMINS = ("a1", "a2")
# POST /api/admin/markets/{id}/backroll.
BACKROLL = "b"
CALLERS = (*DISPATCHERS, *ADMINS, BACKROLL)
# Requests each caller may start. d1's second request is the client's retry
# after a failed or lost response; it re-reads the committed state.
REQUESTS = {"d1": 2, "d2": 1, "a1": 1, "a2": 1, BACKROLL: 1}
# Bets a backroll cancels: those created after its cutoff. A cutoff after the
# last bet cancels nothing; its only effect, closing the market, is covered.
BACKROLL_LATE = (("s3",), ("s2", "s3"), STAKES)

PAYOUT = "payout"                       # settle_binary_market: one row per winning user
STAKE_REFUND = "stake_refund"           # settle_binary_market, no winning pool: one per stake
AMBIGUOUS_REFUND = "ambiguous_refund"   # admin_resolve_market AMBIGUOUS: one per bettor
BACKROLL_REFUND = "backroll_refund"     # admin_backroll_market: one per cancelled bet
VOTE_REWARD = "vote_reward"             # distribute_voter_rewards

# Deliberately broken variants. Each removes or changes one guard and must
# break the property named here; check_settlement.py fails if it does not.
VARIANTS = {
    "finalize_without_row_lock": "no_duplicate_credit",
    "admin_resolve_without_row_lock": "single_terminal_outcome",
    "backroll_without_row_lock": "no_mixed_credit",
    "refund_only_when_total_pool_empty": "settlement_matches_outcome",
    "backroll_skips_first_refund": "settlement_matches_outcome",
    "community_settles_as_proposal": "settlement_matches_outcome",
}
VARIANT_CHANGES = {
    "finalize_without_row_lock":
        "finalize_resolution and private.settle_binary_market both omit the market FOR UPDATE",
    "admin_resolve_without_row_lock":
        "admin_resolve_market and its binary settlement helper both omit the market FOR UPDATE",
    "backroll_without_row_lock":
        "admin_backroll_market reads the market without FOR UPDATE",
    "refund_only_when_total_pool_empty":
        "settle_binary_market refunds stakes when v_total_pool = 0 instead of v_winning_pool = 0",
    "backroll_skips_first_refund":
        "admin_backroll_market deletes multiple bets but skips the first refund",
    "community_settles_as_proposal":
        "settle_binary_market treats a community vote as a proposal and omits rewards",
}


class Credit(NamedTuple):
    """A credit to a wallet with its ledger row(s): who, why and which entitlements."""
    kind: str
    user: str
    covers: frozenset


class Effects(NamedTuple):
    status: str | None = None
    resolved_outcome: str | None = None
    resolved_auto: bool | None = None
    credits: tuple = ()
    cancelled: frozenset = frozenset()  # bets deleted by a backroll
    backrolled: bool = False


class Result(NamedTuple):
    """What a function call returns: an exception, or success with its writes."""
    error: str | None
    outcome: str | None = None
    effects: Effects | None = None


class Caller(NamedTuple):
    pc: str = "idle"           # idle | planned | waiting | locked | unlocked
    used: int = 0              # requests started
    call: tuple = ()           # (function, *arguments) in flight
    read_status: str | None = None
    result: Result | None = None


class State(NamedTuple):
    sides: str
    status: str = CLOSED
    proposal: str | None = None        # markets.proposed_outcome
    window_over: bool = False          # the current dispute, community or voting deadline has passed
    dispute_case: bool = False         # a disputes row exists (unique per market)
    community_tally: str | None = None
    dispute_tally: str | None = None
    late_vote_tally: str | None = None  # tally after the vote holding the market lock commits
    backrolled: bool = False
    live: frozenset = frozenset(STAKES)  # bets rows that still exist
    resolved_outcome: str | None = None
    resolved_auto: bool = False
    ledger: tuple = ()
    lock: str | None = None            # caller holding the market row lock
    callers: tuple = tuple(Caller() for _ in CALLERS)
    # History: the first terminal outcome stored, and how it was reached.
    settled_as: str | None = None
    settled_track: str | None = None


class Step(NamedTuple):
    actor: str
    action: str
    call: tuple = ()
    result: Result | None = None
    detail: str | None = None


def initial_states() -> list[State]:
    return [State(sides=name) for name in STAKE_SIDES]


def side(state: State, stake: str) -> str:
    return STAKE_SIDES[state.sides][stake]


def caller(state: State, name: str) -> Caller:
    return state.callers[CALLERS.index(name)]


def with_caller(state: State, name: str, value: Caller) -> State:
    callers = list(state.callers)
    callers[CALLERS.index(name)] = value
    return state._replace(callers=tuple(callers))


# ── SQL functions ─────────────────────────────────────────────────────────────


def settle_binary_market(state: State, outcome: str, variant: str | None) -> Result:
    """private.settle_binary_market, 20261129000000_baseline.sql.

    Runs inside its caller's transaction after the caller locked the market.
    """
    community = state.status == PENDING and state.proposal is None
    if variant == "community_settles_as_proposal":
        community = False
    if community:
        if not state.window_over:
            return Result("Community resolution window has not ended or market is not binary")
        if state.community_tally != outcome:
            return Result("Community quorum and majority must match outcome")
    if state.status not in (PENDING, DISPUTED, ADMIN_REVIEW):
        return Result(f"Market cannot be finalized from status: {state.status}")

    winners = frozenset(s for s in state.live if side(state, s) == outcome)
    refund_every_stake = not winners                      # v_winning_pool = 0
    if variant == "refund_only_when_total_pool_empty":
        refund_every_stake = not state.live               # v_total_pool = 0
    if refund_every_stake:
        credits = [Credit(STAKE_REFUND, OWNER[s], frozenset({s})) for s in sorted(state.live)]
    else:
        credits = [Credit(PAYOUT, user, frozenset(s for s in winners if OWNER[s] == user))
                   for user in sorted({OWNER[s] for s in winners})]
    # distribute_voter_rewards pays when the total pool is positive; a decisive
    # tally that matches the outcome always has winning voters.
    if community and state.live:
        credits.append(Credit(VOTE_REWARD, VOTERS, frozenset({VOTERS})))

    return Result(None, outcome, Effects(
        status=RESOLVED, resolved_outcome=outcome, resolved_auto=state.status != ADMIN_REVIEW,
        credits=tuple(credits),
    ))


def finalize_resolution(state: State, outcome: str, variant: str | None) -> Result:
    """public.finalize_resolution, 20261129000000_baseline.sql (service role only)."""
    if state.status == ADMIN_REVIEW:
        return Result("Markets in admin_review require admin resolution")
    if state.status == RESOLVED:
        if state.resolved_auto and state.resolved_outcome == outcome:
            # A retry succeeds with the stored outcome and writes nothing.
            return Result(None, outcome)
        return Result("Market cannot be finalized with this outcome after resolution")
    if state.status == PENDING and state.proposal is not None:
        if not state.window_over:
            return Result("Creator proposal dispute window has not ended")
        if state.proposal != outcome:
            return Result("Settlement outcome must match the creator proposal")
    elif state.status == DISPUTED:
        if not state.window_over:
            return Result("Dispute voting window has not ended")
        if state.dispute_tally != outcome:
            return Result("Dispute quorum and majority must match outcome")
    return settle_binary_market(state, outcome, variant)


def admin_resolve_market(state: State, outcome: str, variant: str | None) -> Result:
    """public.admin_resolve_market, 20261206000100_creator_follow_up.sql.

    Its role, JWT, creator and own-proposal checks precede or follow the lock
    and do not depend on settlement state; they are outside the model.
    """
    if state.status == RESOLVED:
        return Result("Market is already resolved")
    if state.status != ADMIN_REVIEW:
        return Result("Market is not in admin_review status")
    if outcome == AMBIGUOUS:
        users = sorted({OWNER[s] for s in state.live})
        credits = tuple(Credit(AMBIGUOUS_REFUND, user,
                               frozenset(s for s in state.live if OWNER[s] == user))
                        for user in users)
        return Result(None, AMBIGUOUS, Effects(
            status=RESOLVED, resolved_outcome=AMBIGUOUS, credits=credits,
        ))
    return settle_binary_market(state, outcome, variant)


def admin_backroll_market(state: State, late: tuple, close: bool, variant: str | None) -> Result:
    """public.admin_backroll_market, 20261130000000_backroll_once_per_market.sql."""
    if state.status == RESOLVED:
        return Result("Cannot backroll a resolved market. Resolve must happen after backroll.")
    if state.backrolled:
        return Result("Market has already been backrolled")
    cancelled = frozenset(s for s in state.live if s in late)
    credits = tuple(Credit(BACKROLL_REFUND, OWNER[s], frozenset({s})) for s in sorted(cancelled))
    if variant == "backroll_skips_first_refund" and len(credits) > 1:
        credits = credits[1:]
    return Result(None, None, Effects(
        status=CLOSED if close else None, credits=credits, cancelled=cancelled, backrolled=True,
    ))


def escalate_to_admin_review(state: State) -> Result:
    """public.escalate_to_admin_review, 20261129000000_baseline.sql."""
    if state.status == DISPUTED:
        tally = state.dispute_tally
    elif state.status == PENDING and state.proposal is None:
        tally = state.community_tally
    else:
        return Result("Market has no vote to escalate")
    if not state.window_over:
        return Result("Market vote has not ended")
    if tally in (YES, NO):
        return Result("Market vote reached a decision")
    return Result(None, None, Effects(status=ADMIN_REVIEW))


def evaluate(state: State, call: tuple, variant: str | None) -> Result:
    function, *args = call
    if function == "finalize_resolution":
        return finalize_resolution(state, args[0], variant)
    if function == "escalate_to_admin_review":
        return escalate_to_admin_review(state)
    if function == "admin_resolve_market":
        return admin_resolve_market(state, args[0], variant)
    if function == "admin_backroll_market":
        return admin_backroll_market(state, args[0], args[1], variant)
    raise ValueError(function)


def takes_row_lock(function: str, variant: str | None) -> bool:
    unlocked = {
        "finalize_without_row_lock": "finalize_resolution",
        "admin_resolve_without_row_lock": "admin_resolve_market",
        "backroll_without_row_lock": "admin_backroll_market",
    }
    return unlocked.get(variant) != function


def plan_transition(state: State) -> tuple | None:
    """apply_transition_rules and its executors, backend/services/market_state_machine.py.

    The request reads the committed market row and its vote counts; the model
    reads both in one step (see the skill's assumptions).
    """
    if state.status == PENDING and state.window_over:
        if state.proposal is not None:
            return ("finalize_resolution", state.proposal)
        tally = state.community_tally
    elif state.status == DISPUTED and state.window_over:
        tally = state.dispute_tally
    else:
        return None
    if tally in (YES, NO):
        return ("finalize_resolution", tally)
    return ("escalate_to_admin_review",)


# ── Transitions ───────────────────────────────────────────────────────────────


def commit(state: State, effects: Effects | None) -> State:
    if effects is None:
        return state
    before = state
    state = state._replace(
        status=effects.status or state.status,
        resolved_outcome=effects.resolved_outcome or state.resolved_outcome,
        resolved_auto=state.resolved_auto if effects.resolved_auto is None else effects.resolved_auto,
        ledger=state.ledger + effects.credits,
        live=state.live - effects.cancelled,
        backrolled=state.backrolled or effects.backrolled,
    )
    if state.status == RESOLVED and state.settled_as is None:
        track = {ADMIN_REVIEW: "admin decision", DISPUTED: "dispute vote"}.get(before.status)
        if before.status == PENDING:
            track = "community vote" if before.proposal is None else "proposal"
        state = state._replace(settled_as=state.resolved_outcome, settled_track=track)
    return state


def call_steps(state: State, name: str, call: tuple, me: Caller, variant: str | None):
    if not takes_row_lock(call[0], variant):
        result = evaluate(state, call, variant)
        yield (Step(name, "call", call, result, "reads the market without the row lock"),
               with_caller(state, name, me._replace(pc="unlocked", call=call, result=result)))
    elif state.lock is None:
        result = evaluate(state, call, variant)
        locked = with_caller(state, name, me._replace(pc="locked", call=call, result=result))
        yield Step(name, "call", call, result, "takes the market lock"), locked._replace(lock=name)
    else:
        yield (Step(name, "call", call, None, f"waits for the market lock held by {state.lock}"),
               with_caller(state, name, me._replace(pc="waiting", call=call)))


def successors(state: State, variant: str | None = None) -> Iterator[tuple[Step, State]]:
    free = state.lock is None

    # Creator, or an admin after 72 hours, starts a resolution track on a closed market.
    if free and state.status == CLOSED:
        for outcome in (YES, NO):
            yield (Step("creator", "propose_resolution", (outcome,)),
                   state._replace(status=PENDING, proposal=outcome, window_over=False))
        # POST /api/markets/{id}/community-resolution: guarded UPDATE ... WHERE status = 'closed'.
        yield (Step("creator", "start_community_resolution"),
               state._replace(status=PENDING, proposal=None, window_over=False, community_tally=None))

    # file_dispute: the first concern opens the case and the 48-hour vote.
    if (free and state.status == PENDING and state.proposal is not None
            and not state.window_over and not state.dispute_case):
        yield (Step("filer", "file_dispute"),
               state._replace(status=DISPUTED, dispute_case=True, window_over=False, dispute_tally=None))

    # A vote that changes the tally class can pass its guard just before the
    # deadline and keep the lock after expiry. A dispatcher can still read the
    # earlier committed tally. No other call can write until the vote commits.
    if state.status in (PENDING, DISPUTED) and not state.window_over:
        if state.status == PENDING and state.proposal is not None:
            yield (Step("clock", "dispute_window_ends"), state._replace(window_over=True))
        else:
            field = "community_tally" if state.status == PENDING else "dispute_tally"
            for tally in (YES, NO, INCONCLUSIVE):
                yield (Step("clock", "vote_window_ends", detail=f"{field.split('_')[0]} vote: {tally}"),
                       state._replace(window_over=True, **{field: tally}))
                if free:
                    # 2?1 can become 2?2, and 1?1 can become 2?1 or 1?2.
                    # Transitions within the same tally class are indistinguishable here.
                    later = (YES, NO) if tally == INCONCLUSIVE else (INCONCLUSIVE,)
                    for final_tally in later:
                        yield (Step("clock", "vote_window_ends_with_pending_vote",
                                    detail=f"{field}: committed {tally}, after vote {final_tally}"),
                               state._replace(window_over=True, lock="voter",
                                              late_vote_tally=final_tally, **{field: tally}))

    if state.lock == "voter":
        field = "community_tally" if state.status == PENDING else "dispute_tally"
        yield (Step("voter", "vote_commits", detail=state.late_vote_tally),
               state._replace(lock=None, late_vote_tally=None, **{field: state.late_vote_tally}))

    for name in CALLERS:
        me = caller(state, name)
        if me.pc == "idle" and me.used < REQUESTS[name]:
            # A request starts only when the committed state could let it write.
            # Any other request fails or finds nothing to do, writes nothing and
            # holds the lock only briefly, so leaving it out loses no reachable
            # market state: the same steps can happen in the same order without it.
            started = me._replace(used=me.used + 1)
            if name in DISPATCHERS:
                plan = plan_transition(state)
                if plan is not None:
                    yield (Step(name, "read", plan, detail=state.status),
                           with_caller(state, name, started._replace(
                               pc="planned", call=plan, read_status=state.status)))
            elif name in ADMINS:
                if state.status == ADMIN_REVIEW:
                    for outcome in (YES, NO, AMBIGUOUS):
                        yield from call_steps(state, name, ("admin_resolve_market", outcome), started, variant)
            elif state.status != RESOLVED:
                for late in BACKROLL_LATE:
                    for close in (True, False):
                        yield from call_steps(
                            state, name, ("admin_backroll_market", late, close), started, variant)
        elif me.pc == "planned":
            yield from call_steps(state, name, me.call, me, variant)
        elif me.pc == "waiting" and free:
            result = evaluate(state, me.call, variant)
            acquired = with_caller(state, name, me._replace(pc="locked", result=result))
            yield Step(name, "acquire", me.call, result), acquired._replace(lock=name)
        elif me.pc in ("locked", "unlocked"):
            after = commit(state, me.result.effects)
            if me.pc == "locked":
                after = after._replace(lock=None)
            detail = None
            if name in DISPATCHERS and me.result.error:
                # normalize_market_state swallows the error only when the
                # market moved on since this request read it.
                detail = "swallowed" if after.status != me.read_status else "raised"
            idle = Caller(used=me.used)
            yield Step(name, "commit", me.call, me.result, detail), with_caller(after, name, idle)


# ── Properties ────────────────────────────────────────────────────────────────


def credits_for(state: State, entitlement: str) -> list[str]:
    return [credit.kind for credit in state.ledger if entitlement in credit.covers]


def single_terminal_outcome(state: State) -> bool:
    """Once the market is resolved, it stays resolved with the same outcome."""
    return state.settled_as is None or (
        state.status == RESOLVED and state.resolved_outcome == state.settled_as)


def no_duplicate_credit(state: State) -> bool:
    """No stake, and not the voters' reward, is credited twice by the same kind of credit."""
    return len(state.ledger) < 2 or all(
        len(kinds) == len(set(kinds)) for kinds in (credits_for(state, e) for e in ENTITLEMENTS))


def no_mixed_credit(state: State) -> bool:
    """No stake is credited by two different kinds of credit, such as a payout and a refund."""
    return len(state.ledger) < 2 or all(len(set(credits_for(state, e))) <= 1 for e in ENTITLEMENTS)


def expected_settlement(state: State) -> Counter:
    """The credits the stored outcome entitles the remaining bets and voters to."""
    outcome = state.resolved_outcome
    if outcome == AMBIGUOUS:
        return Counter(Credit(AMBIGUOUS_REFUND, user, frozenset(s for s in state.live if OWNER[s] == user))
                       for user in {OWNER[s] for s in state.live})
    winners = {s for s in state.live if side(state, s) == outcome}
    if winners:
        expected = Counter(Credit(PAYOUT, user, frozenset(s for s in winners if OWNER[s] == user))
                           for user in {OWNER[s] for s in winners})
    else:
        expected = Counter(Credit(STAKE_REFUND, OWNER[s], frozenset({s})) for s in state.live)
    if state.settled_track == "community vote" and state.live:
        expected[Credit(VOTE_REWARD, VOTERS, frozenset({VOTERS}))] += 1
    return expected


def settlement_matches_outcome(state: State) -> bool:
    """Every deleted bet is refunded, and settlement credits match the stored outcome."""
    return Counter(state.ledger) == expected_credits(state)


def expected_credits(state: State) -> Counter:
    credits = Counter(Credit(BACKROLL_REFUND, OWNER[s], frozenset({s}))
                      for s in STAKES if s not in state.live)
    if state.status == RESOLVED:
        credits.update(expected_settlement(state))
    return credits


PROPERTIES = {
    "single_terminal_outcome": single_terminal_outcome,
    "no_duplicate_credit": no_duplicate_credit,
    "no_mixed_credit": no_mixed_credit,
    "settlement_matches_outcome": settlement_matches_outcome,
}
HARM = {
    "single_terminal_outcome": "a settled market changes its outcome or leaves `resolved`, so "
                               "wallets and the published result disagree",
    "no_duplicate_credit": "a winner is paid twice or a stake refunded twice, minting coins",
    "no_mixed_credit": "one stake is both paid out and refunded, or refunded by two paths",
    "settlement_matches_outcome": "the ledger does not pay exactly what the stored outcome promises: "
                                  "a stake is lost, credited early, or credited under another outcome",
}


# ── Plain-words narration ─────────────────────────────────────────────────────


def describe_call(call: tuple) -> str:
    function, *args = call
    if function == "admin_backroll_market":
        late, close = args
        bets = ", ".join(late) if late else "none"
        return f"admin_backroll_market(cancel bets {bets}, close={str(close).lower()})"
    return f"{function}({', '.join(args)})"


def describe_credit(credit: Credit) -> str:
    covers = ", ".join(sorted(credit.covers))
    return f"{credit.kind} to {credit.user} for {covers}"


def describe_market(state: State) -> str:
    parts = [state.status]
    if state.status == RESOLVED:
        auto = "automatically" if state.resolved_auto else "by admin"
        parts[0] = f"resolved {state.resolved_outcome} ({auto})"
    elif state.status in (PENDING, DISPUTED):
        track = f"proposal {state.proposal}" if state.proposal and state.status == PENDING else (
            "community vote" if state.status == PENDING else "dispute vote")
        window = "deadline passed" if state.window_over else "window open"
        parts.append(f"{track}, {window}")
    if state.backrolled:
        parts.append(f"bets left: {', '.join(sorted(state.live)) or 'none'}")
    return "; ".join(parts)


def describe_step(step: Step, after: State) -> str:
    who = {"creator": "The creator", "filer": "A user", "clock": "Time passes:"}.get(step.actor, step.actor)
    if step.action == "propose_resolution":
        text = f"{who} calls propose_resolution({step.call[0]})"
    elif step.action == "start_community_resolution":
        text = f"{who} starts community resolution"
    elif step.action == "file_dispute":
        text = f"{who} calls file_dispute and opens the dispute vote"
    elif step.action == "dispute_window_ends":
        text = f"{who} the proposal's dispute window ends"
    elif step.action == "vote_window_ends":
        text = f"{who} the voting window ends ({step.detail})"
    elif step.action == "vote_window_ends_with_pending_vote":
        text = f"{who} the voting window ends with an uncommitted vote ({step.detail})"
    elif step.action == "vote_commits":
        text = f"The vote commits and the tally becomes {step.detail}"
    elif step.action == "read":
        if step.call:
            text = f"{who} reads the market ({step.detail}) and plans {describe_call(step.call)}"
        else:
            text = f"{who} reads the market ({step.detail})"
    elif step.action in ("call", "acquire"):
        verb = "calls" if step.action == "call" else "gets the market lock for"
        text = f"{who} {verb} {describe_call(step.call)}"
        if step.action == "call":
            text += f" and {step.detail}"
        if step.result is not None:
            outcome = (f"will fail: {step.result.error}" if step.result.error
                       else f"will return {step.result.outcome or 'success'}")
            credits = step.result.effects.credits if step.result.effects else ()
            if credits:
                outcome += " and post " + "; ".join(map(describe_credit, credits))
            text += f"; the body {outcome}"
    elif step.action == "commit":
        if step.result.error:
            text = f"{who}'s transaction rolls back ({step.result.error})"
            if step.detail:
                text += f"; the request error is {step.detail}"
        else:
            text = f"{who} commits {describe_call(step.call)}"
            if step.result.outcome:
                text += f", returning {step.result.outcome}"
            if not step.result.effects:
                text += " with no writes"
    else:
        text = f"{who} {step.action}"
    return f"{text}. Market: {describe_market(after)}."


def describe_violation(name: str, state: State) -> str:
    if name == "single_terminal_outcome":
        return (f"The market was first resolved {state.settled_as}; now it is "
                f"{state.status} with outcome {state.resolved_outcome}.")
    if name in ("no_duplicate_credit", "no_mixed_credit"):
        for entitlement in ENTITLEMENTS:
            kinds = credits_for(state, entitlement)
            if len(kinds) > 1:
                return f"{entitlement} is credited {len(kinds)} times: {', '.join(kinds)}."
    if name == "settlement_matches_outcome":
        settled = Counter(state.ledger)
        expected = expected_credits(state)
        missing = expected - settled
        extra = settled - expected
        parts = []
        if missing:
            parts.append("missing " + "; ".join(sorted(map(describe_credit, missing.elements()))))
        if extra:
            parts.append("unexpected " + "; ".join(sorted(map(describe_credit, extra.elements()))))
        return f"{describe_market(state)}: {', '.join(parts)}."
    return "Violated."


def describe_start(state: State) -> str:
    bets = ", ".join(f"{s} ({OWNER[s]} {side(state, s)})" for s in STAKES)
    return f"A closed binary market with bets {bets}."
