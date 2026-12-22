---
name: verify-settlement
description: Model-check that a Pheme binary market settles exactly once (one terminal outcome, no duplicate or mixed payouts, refunds or voter rewards) across every order of concurrent dispatcher requests, retries, admin decisions and backrolls, then replay a representative settlement in real PostgreSQL. Use when a change touches finalize_resolution, private.settle_binary_market, admin_resolve_market, admin_backroll_market, escalate_to_admin_review, file_dispute, propose_resolution, private.distribute_voter_rewards, the community-resolution start route or backend/services/market_state_machine.py, when a new migration replaces any of them, or when asked whether settlement can double-pay. Its UPKEEP.md brings the model back in line with the code and records each property as in-sync, updated, bug or blocked; use it when scripts/skill_upkeep.py check fails on this skill, when its changes command lists settlement code, or for a catch-up pass.
---

# Verify settlement

A bounded model of binary-market settlement, an explicit-state checker that
explores every order of its steps, and a replay of one of those orders against
the real SQL functions. Read this cold, mid-change. Paths are from the
repository root.

Two kinds of evidence come out of it. Label them separately when you report:

- **Bounded model** (`scripts/formal/check_settlement.py`): every reachable
  state within the bounds in section 4 satisfies the properties. It runs no
  SQL. It proves the design of guards, locks and retries as mapped in
  section 5, not the code itself.
- **PostgreSQL** (`scripts/db/settlement_replay.py` inside
  `scripts/db/test_migrations.py`): one representative behavior of the model,
  executed step by step with the real functions and real lock waits, matches
  the model's market, bets, ledger rows, amounts and wallets after every
  step. It proves the mapping for that behavior, not for every order.

## 1. What is verified

| Property | In one sentence | Harm if broken |
| --- | --- | --- |
| `single_terminal_outcome` | Once the market is resolved, it stays resolved with the same outcome. | Wallets and the published result disagree. |
| `no_duplicate_credit` | No stake, and not the voters' reward, is credited twice by the same kind of credit. | A winner is paid twice or a stake refunded twice, minting coins. |
| `no_mixed_credit` | No stake is credited by two different kinds of credit, such as a payout and a refund. | One stake is both paid out and refunded. |
| `settlement_matches_outcome` | Every deleted bet is refunded, and settlement credits match the stored outcome. | A stake is lost, credited early or credited under another outcome. |

An entitlement is one bet (a `bets` row), plus one for the winning community
voters' rewards, which `private.distribute_voter_rewards` posts in a single
loop. Kinds of credit: `payout` (one per winning user), `stake_refund` (one per
bet when the winning pool is zero), `ambiguous_refund` (one per bettor on an
AMBIGUOUS decision), `backroll_refund` (one per cancelled bet) and
`vote_reward`. A repeated successful call need not add a ledger row:
`finalize_resolution` returns the stored outcome to a retry and writes nothing.

Result at the [sync record's](UPKEEP.md#sync-record) revision: all four properties hold in 1,457,146
reachable states (3,090,884 transitions, 23 steps deep), about a minute on a
laptop.

## 2. When to run it

Run the model check when a change touches any file or function in the table in
section 5, including a new migration that replaces one of those functions
(`CREATE OR REPLACE FUNCTION`), a change to the order of a function's guards,
locks or writes, or a change to which RPC the dispatcher calls and with which
outcome. Run the PostgreSQL replay whenever that SQL changes; CI runs both on
every pull request.

Not needed for changes to notifications, badges, leaderboards, amounts shown
in the UI, multiple-choice markets or authorization alone (section 4 lists
what the model leaves out). Use the
[verify-pheme skill](../verify-pheme/SKILL.md) for those.

## 3. Run

Python 3.12, standard library only, no Docker:

```sh
python scripts/formal/test_check_settlement.py   # the checker's own tests, < 1 s
python scripts/formal/check_settlement.py        # model, broken variants, replay trace
```

The second command prints the bounds, then one line per check, and exits
non-zero on any `FAIL`:

```text
PASS model: 4 properties hold in all 1,457,146 reachable states (...) in 62.0 s.
PASS finalize_without_row_lock breaks no_duplicate_credit in 8 steps (...).
PASS admin_resolve_without_row_lock breaks single_terminal_outcome in 9 steps (...).
PASS backroll_without_row_lock breaks no_mixed_credit in 7 steps (...).
PASS refund_only_when_total_pool_empty breaks settlement_matches_outcome in 5 steps (...).
PASS backroll_skips_first_refund breaks settlement_matches_outcome in 2 steps (...).
PASS community_settles_as_proposal breaks settlement_matches_outcome in 5 steps (...).
PASS scripts/formal/settlement_trace.json is the model's witness (11 steps, ...).
```

Each broken-variant line is followed by its shortest counterexample, step by
step in the code's terms. `--variant <name>` prints one of them alone.

The PostgreSQL replay runs inside the disposable-database harness. With Docker
running and `npm ci` complete ([MIGRATIONS.md](../../../docs/MIGRATIONS.md#reproducible-verification)):

```sh
python scripts/db/test_migrations.py
```

Look for `settlement model trace replayed: 11 steps matched in PostgreSQL`.
It uses the harness project `pheme-migrations` under the same ownership claim as
every other harness check, and removes its rows when it passes. A failed
replay leaves them in the disposable database for inspection.

## 4. The model

Source: `scripts/formal/settlement_model.py` (actions, properties, broken
variants) and `scripts/formal/check_settlement.py` (breadth-first search,
so every counterexample is a shortest one).

**Bounds.** One binary market that starts `closed` with three bets, `s1` and
`s2` by `u1` and `s3` by `u2`, in two side layouts: mixed (YES, NO, NO) and
all-YES (so NO has no winning pool). Two concurrent dispatcher requests,
`d1` and `d2`, of which `d1` may retry once; two admin decisions (`a1` and
`a2`, one each, YES, NO or AMBIGUOUS); and one backroll request (cancelling
`s3`, `s2`–`s3` or all bets, closing the market or not). The creator
proposes YES or NO, or starts community resolution, whenever the market is
closed; one user may open the dispute; each deadline passes once per window,
ending its vote YES, NO or INCONCLUSIVE. In each voting window at most one
tally-changing vote can hold the market lock across expiry. The abstraction
covers a 2?1 majority becoming a 2?2 tie and a 1?1 tie becoming a 2?1 majority,
in either direction. Admin proposals use the same modeled fields as creator
proposals.

Only reachable combinations appear: every state is built from `closed` by the
modeled functions. A request starts only when the committed state could let it
write (a dispatcher with a due transition, an admin decision on an
`admin_review` market, a backroll of an unresolved market). Any other request
fails or finds nothing to do, writes nothing and holds the lock only briefly,
so leaving it out loses no reachable market state.

**Steps and transactions.** Each modeled SQL function locks the market row
first and does all its modeled reads and writes under that lock, so a call is
three steps: `call` (the statement starts and takes the lock or waits),
`acquire` and `commit`. The body is evaluated when the lock is taken and its writes
become visible at commit. The dispatcher (`normalize_market_state`) reads the
committed row and its vote counts without a lock, plans one RPC, and may call
it much later. Atomic steps that also take the row lock (`propose_resolution`,
the community start, `file_dispute`) happen only while the lock is free.

**PostgreSQL assumptions.** Where a check confirms one, it is named; the
rest come from reading the code:

- An RPC is one transaction. Its writes stay invisible until it commits
  (replay steps 7–8), and a failed one rolls back every write, including
  notifications prepared before the failure (`supabase/tests/governance_settlement.sql`).
- READ COMMITTED: a `SELECT ... FOR UPDATE` that waited returns the row as
  the holder committed it (replay step 10 returns the stored outcome).
- A released row lock goes to the waiting transaction (replay steps 9–10).
- Every write to the modeled fields takes the market row lock: the modeled
  functions lock it; the community start is a single guarded `UPDATE`; votes
  (`cast_community_vote`, `cast_dispute_vote`) lock it and are refused after
  their deadline. A vote that passed the check may commit after expiry.
  `place_bet` refuses closed markets, so only a backroll deletes bets.
- `clock_timestamp()` and the API server's clock agree and only move forward.
- `yes_pool_total` and `no_pool_total` equal the live bets on each side, so
  "the winning pool is zero" is "no live bet on the outcome".

**Amounts, rounding and rewards.** The model tracks which entitlements each
credit covers, not its size. The committed replay checks payout and backroll
refund amounts. A payout is
`trunc(stake * total / winning, 2)`, a refund equals its stake, a voter reward
is `round(total * 0.04 / winning voters, 2)` each. Truncation leaves sub-cent
remainders unpaid; that is outside the properties. The model expects a voter reward whenever a community-vote settlement has a positive pool. The SQL skips
a reward that rounds to 0.00 (below 0.125 coins of pool per winning voter);
the model assumes pools above that.

**Outside the model.** Multiple-choice markets (`resolve_multichoice_market`,
AMBIGUOUS on option markets); authorization (roles, the JWT binding, creator
and own-proposal exclusions, voter eligibility); notifications, badges and
leaderboards; betting and closing (`place_bet`, `close_expired_market`);
concerns after the first; clock skew; more than one market or more requests
than the bounds; liveness (transitions are lazy, so nothing guarantees a due
market settles). The dispatcher reads the market row and then the vote counts
and the YES and NO counts in separate queries. The model abstracts this as
one read of the last committed tally, with a late vote able to commit before
or after that read. It does not enumerate separate query snapshots or changes
caused by reopening a window between queries. Finalization and escalation
recheck the current window and tally under the market lock.

## 5. Code mapping

The [sync record](UPKEEP.md#sync-record) gives, per property, the revision at
which the model and the replay were last confirmed to describe this code, and
the result. [UPKEEP.md](UPKEEP.md) is the procedure that advances it.

| Model step | Code | Modeled guards and writes | Lock |
| --- | --- | --- | --- |
| `propose_resolution` | `public.propose_resolution`; same fields: `public.admin_propose_resolution` | `closed` → `pending_resolution` with proposal, new dispute window | `FOR UPDATE` `:316` |
| `start_community_resolution` | `start_community_resolution` (route) | `UPDATE ... WHERE status = 'closed'` → `pending_resolution`, no proposal, new window | row lock of the `UPDATE` |
| `file_dispute` | `public.file_dispute` | proposal, window open, no `disputes` row (`disputes_market_id_key`) → `disputed`, 48-hour vote | `FOR UPDATE` `:79` |
| `dispute_window_ends`, `vote_window_ends` | deadlines `dispute_deadline`, `resolution_window_end`, `disputes.voting_deadline`; votes `public.cast_community_vote`, `public.cast_dispute_vote` | a vote admitted before expiry may commit after it, changing the prior committed tally | votes lock the market (`baseline.sql:592`, `creator_follow_up.sql:165`) |
| dispatcher `read` | `apply_transition_rules`, the three `_execute_*` executors below, `_vote_counts` and `_TRANSITIONS` | expired proposal → `finalize_resolution(proposal)`; ended vote with `DISPUTE_VOTE_QUORUM` or `COMMUNITY_VOTE_QUORUM` (3) votes or more and no tie → `finalize_resolution(winner)`, else `escalate_to_admin_review` | none |
| dispatcher error | `normalize_market_state` | error swallowed when the status moved on, raised otherwise; the client may retry | none |
| `finalize_resolution` | `public.finalize_resolution` | `admin_review` → error; `resolved` → success without writes if resolved automatically with the same outcome, else error; proposal window ended and outcome matches; dispute window ended and majority matches; then settle | `FOR UPDATE` `:1125` |
| settle | `private.settle_binary_market`, `private.distribute_voter_rewards` | community window ended and majority matches; status in `pending_resolution`, `disputed`, `admin_review`; `resolved`, `resolved_automatically = status <> 'admin_review'`; one payout per winning user, or one refund per bet when the winning pool is zero; voter rewards on the community track | caller's transaction; `FOR UPDATE` `:212`, profiles `:234` |
| `escalate_to_admin_review` | `public.escalate_to_admin_review` | disputed or community vote, window ended, no decision → `admin_review` | `FOR UPDATE` `:966` |
| `admin_resolve_market` | `public.admin_resolve_market` | `resolved` → error; not `admin_review` → error; AMBIGUOUS → one refund per bettor; YES/NO → settle | `FOR UPDATE` `:231`, profiles `:255` |
| `admin_backroll_market` | `public.admin_backroll_market` | `resolved` → error; already backrolled → error; refund and delete bets after the cutoff; optionally `closed` | `FOR UPDATE` `:52` |

A lock line number without a file name is in the file that defines the row's
first function (Tracked code, below).

### Tracked code

Each row names a function or value and its definition. SQL rows include
input types to distinguish overloads. The scanner recognizes the current
settlement types (`uuid`, `text`, `boolean`, `timestamp with time zone`),
including `bool` and `timestamptz`. It reads bare types and Pheme's `p_`
parameter names. Other forms for a tracked name require review.

In `supabase/migrations/` file-name order, cite the last statement that
creates or alters the function (other than `OWNER TO`). Declarations can
span lines. Python rows cite the module where the
function or value is defined. If it moves, update the path even when the
old module still imports it.

`python scripts/skill_upkeep.py check` fails when a later migration replaces,
alters, drops or renames one of these functions. It also fails when a migration
may touch one in a statement it cannot resolve, such as dynamic SQL in a
`DO` block, an unqualified name or a parameter declared with `%TYPE`.
Review the statement and cite it here if it is the effective definition.
It fails when a Python name disappears, and, with `--base`, when
a row leaves this table without a Retired tracking entry. `changes` lists
every change since the sync record's revision. That includes a change to
anything a tracked Python name reaches in its module, such as a constant or a
helper, compared by syntax tree so that comments and formatting do not count
([UPKEEP.md](UPKEEP.md)).

| Code | Defined in | Model step |
| --- | --- | --- |
| `public.propose_resolution(uuid, text, uuid)` | `supabase/migrations/20261206000100_creator_follow_up.sql:303` | `propose_resolution` |
| `public.admin_propose_resolution(uuid, uuid, text, text)` | `supabase/migrations/20261206000100_creator_follow_up.sql:16` | `propose_resolution` |
| `start_community_resolution` | `backend/routers/markets.py` | `start_community_resolution` |
| `public.file_dispute(uuid, uuid, text)` | `supabase/migrations/20261206000100_creator_follow_up.sql:55` | `file_dispute` |
| `public.cast_community_vote(uuid, uuid, text)` | `supabase/migrations/20261129000000_baseline.sql:576` | `vote_window_ends` |
| `public.cast_dispute_vote(uuid, uuid, text)` | `supabase/migrations/20261206000100_creator_follow_up.sql:141` | `vote_window_ends` |
| `apply_transition_rules` | `backend/services/market_state_machine.py` | dispatcher `read` |
| `_execute_finalize_creator_transition` | `backend/services/market_state_machine.py` | dispatcher `read` |
| `_execute_disputed_tally_transition` | `backend/services/market_state_machine.py` | dispatcher `read` |
| `_execute_community_tally_transition` | `backend/services/market_state_machine.py` | dispatcher `read` |
| `_vote_counts` | `backend/services/market_state_machine.py` | dispatcher `read` |
| `normalize_market_state` | `backend/services/market_state_machine.py` | dispatcher error |
| `_TRANSITIONS` | `backend/services/market_state_machine.py` | dispatcher `read`: which executor each due transition runs |
| `DISPUTE_VOTE_QUORUM` | `backend/services/market_state_machine.py` | dispatcher `read`: votes a dispute needs to finalize |
| `COMMUNITY_VOTE_QUORUM` | `backend/services/market_state_machine.py` | dispatcher `read`: votes a community vote needs to finalize |
| `public.finalize_resolution(uuid, text)` | `supabase/migrations/20261129000000_baseline.sql:1111` | `finalize_resolution` |
| `private.settle_binary_market(uuid, text)` | `supabase/migrations/20261129000000_baseline.sql:190` | settle |
| `private.distribute_voter_rewards(uuid, text)` | `supabase/migrations/20261129000000_baseline.sql:71` | settle |
| `public.escalate_to_admin_review(uuid)` | `supabase/migrations/20261129000000_baseline.sql:954` | `escalate_to_admin_review` |
| `public.admin_resolve_market(uuid, text, uuid)` | `supabase/migrations/20261206000100_creator_follow_up.sql:203` | `admin_resolve_market` |
| `admin_resolve_market` | `backend/routers/admin.py` | `admin_resolve_market` (route forwarding to the RPC) |
| `public.admin_backroll_market(uuid, uuid, timestamp with time zone, boolean)` | `supabase/migrations/20261130000000_backroll_once_per_market.sql:21` | `admin_backroll_market` |
| `backroll_market` | `backend/routers/admin.py` | `admin_backroll_market` (route forwarding to the RPC) |

The model, checker and replay themselves are `scripts/formal/` and
`scripts/db/settlement_replay.py`.

### Reviewed SQL

If the scanner flags a statement and review confirms it leaves a tracked
function unchanged, record the migration path and line, the function
signature as written in Tracked code, and the reason here. A row applies
only to that function at that statement.

| Statement | Code | Reason |
| --- | --- | --- |

The avatar revision migration adds owner-only photo metadata to `profiles`.
It leaves the settlement functions, wallet fields and their grants unchanged.
See [the migration](../../../supabase/migrations/20261221010000_avatar_revision.sql).

### Retired tracking

When code stops taking part in settlement, move its row here with the reason
and the issue or pull request that decided it. Removing a row from Tracked
code any other way fails `check --base`. A retired row can be deleted once
the change that retired it is on `main`.

| Code | Reason |
| --- | --- |

## 6. Reading a result

- **`FAIL model`** prints a shortest counterexample. Treat it as a finding
  until you show otherwise. First check the mapping: is the step that the
  counterexample splits really indivisible in the code, and are the guards the
  ones in section 5? If the model is wrong, fix the model and say so. If the
  code is wrong, report the counterexample in the code's terms. Never weaken a
  property or a bound to make it pass, and change product code only when the
  task asks for it.
- **`FAIL <variant>: ... still holds`**: the property can no longer detect the
  break it exists for. The model changed in a way that hides it; restore that.
- **`FAIL ... settlement_trace.json is not the model's witness`**: the model's
  behavior changed. Run `python scripts/formal/check_settlement.py
  --write-trace`, review the new steps, then rerun the replay.
- **Replay failure** names the step and the field: a status, the bets, the
  ledger rows with amounts, a wallet, a session that did not wait for or get
  the lock, or a returned outcome or exception. The SQL now behaves
  differently from the model for that behavior. Decide which one changed: a
  regression in the SQL is a finding; an intended SQL change means updating
  the model first (section 7).
- A pass covers the bounds in section 4 and the replayed behavior, not the
  whole system.

## 7. When settlement code changes

The checker reads only the model, so it keeps passing after a migration
replaces a function the model describes. Follow [UPKEEP.md](UPKEEP.md)
whenever tracked code changes, on purpose or not: in the change itself when
`python scripts/skill_upkeep.py check` fails or `changes --base origin/main`
lists settlement code, and as a catch-up pass with `changes` alone. It updates
the mapping and the model from the code, reruns the checker, its broken
variants and the replay, and records each property as `in-sync`, `updated`,
`bug` or `blocked`.

Extend `scripts/db/settlement_replay.py` when a regenerated trace uses a step
it does not run yet; it stops with that message.

## 8. Broken variants

Each changes the model deliberately. `check_settlement.py` fails unless the
variant breaks its property.

| Variant | Change | Breaks | Counterexample |
| --- | --- | --- | --- |
| `finalize_without_row_lock` | `finalize_resolution` and `private.settle_binary_market` omit their market `FOR UPDATE` | `no_duplicate_credit` | Two requests read the expired proposal and both settle it: u1 is paid twice. |
| `admin_resolve_without_row_lock` | `admin_resolve_market` and `private.settle_binary_market` omit their market `FOR UPDATE` | `single_terminal_outcome` | Two admins decide YES and NO on the same escalated market; the second commit turns YES into NO. |
| `backroll_without_row_lock` | `admin_backroll_market` reads without `FOR UPDATE` | `no_mixed_credit` | A backroll reads the market before a settlement commits and refunds a bet that was just paid out. |
| `refund_only_when_total_pool_empty` | `settle_binary_market` refunds when `v_total_pool = 0` instead of `v_winning_pool = 0` | `settlement_matches_outcome` | NO wins with no NO bets: every stake disappears with nothing refunded. |
| `backroll_skips_first_refund` | A backroll deletes multiple bets but skips the first refund | `settlement_matches_outcome` | A cancelled bet disappears with no refund. |
| `community_settles_as_proposal` | Settlement treats a community vote as a proposal | `settlement_matches_outcome` | A decisive community vote settles without paying voter rewards. |

Removing both market `FOR UPDATE` clauses from the real `finalize_resolution`
and `private.settle_binary_market` reproduces the first variant in
PostgreSQL: the replay then fails at step 11 with u1's 125.00 payout posted
twice.
