# Governance: resolution, disputes, voting and admin review

After a market closes it settles through one of two tracks: the creator
proposes an outcome and others may dispute it within a window, or the
community votes. Escalated markets go to admin adjudication. Admins also
approve or deny proposed markets, follow up on creators and can backroll
bets. Settlement pays winners and voters in one database transaction.

## Sub-features

- `gov-review` approves or denies a proposed market on `/admin/review`.
- `gov-propose` lets the creator propose an outcome after close.
- `gov-dispute` opens a dispute in the window and records dispute votes.
- `gov-community` starts community resolution and records community votes.
- `gov-admin` lets an admin propose or resolve an escalated market and backroll bets.
- `gov-dashboard` shows the admin queues, timers and weekly activity on `/admin`.
- `gov-settle` pays winners and voters once, and refunds when required.

## How to get to it (user POV)

- Open a closed, proposed, disputed or community market at `/markets/<slug>`.
- Open `/resolutions` for markets awaiting a decision.
- As an admin, open `/admin` and follow `Review proposals`, `Resolve markets`,
  `Creator follow-up` or `Monitor disputes`.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md). Build each state with
`marketIn(state, setup)`; read [MARKET_LIFECYCLE.md](../../../../docs/MARKET_LIFECYCLE.md)
for which states and viewers apply.

- **Source.** `backend/services/market_state_machine.py` (deadline
  transitions), `backend/routers/markets.py` (resolve, dispute, community
  resolution), `backend/routers/resolution.py`, `backend/routers/admin.py`,
  `backend/services/market_totals.py` (vote tallies and bettor counts),
  `backend/schemas/market.py` (the two review responses);
  `frontend/src/app/markets/[id]/detail-client.tsx`,
  `frontend/src/app/resolutions/`, `frontend/src/app/admin/`,
  `frontend/src/components/dispute-concern-form.tsx`,
  `frontend/src/components/pending-resolution-list.tsx`,
  `frontend/src/components/resolution-card.tsx`,
  `frontend/src/lib/resolution-stage.ts` (the one reading of a market's
  stage and deadline, shared by Home, `/resolutions` and the market page),
  `frontend/src/lib/use-resolution-countdown.ts`,
  `frontend/src/lib/use-dispute-voting.ts` (reconciles eligibility and vote totals),
  `frontend/src/components/admin-dispute-submissions.tsx`,
  `frontend/src/lib/backroll.ts`, `frontend/src/lib/admin-dashboard.ts`,
  `frontend/src/lib/query/queries/markets.ts` (resolution reads),
  `frontend/src/lib/query/mutations/markets.ts` (proposals, disputes, votes),
  `frontend/src/lib/query/queries/admin.ts`,
  `frontend/src/lib/query/mutations/admin.ts`, `frontend/src/lib/query/invalidators.ts` (what each action refreshes; a backroll also refreshes the admin's wallet, bets, positions and ledger), `frontend/src/lib/api.ts`
  (`reviewMarket`, typed by action) and `frontend/src/lib/types.ts` (the review
  response types); settlement and governance functions in `supabase/migrations/`.
- **Fixtures.** `marketIn` from `frontend/e2e/controls/market-states.ts`
  builds `open`, `closed`, `resolved`, `proposed`, `disputed`, `community`
  and `admin_review` markets with real bettors, disputers and voters made
  through the API. `adminProposer` makes the `proposed` or `disputed` proposal
  an admin's through creator follow-up (the creator may then file a concern but
  still cannot vote). `support/resolve-queue.ts` opens cards on
  `/admin/resolve`.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_market_state_machine.py
  tests/test_admin_resolution_route.py tests/test_admin_review_queue.py
  tests/test_dispute_submissions.py tests/test_row_limits.py
  tests/test_admin_review_response.py`. From `frontend/`: `pnpm exec vitest run
  src/lib/__tests__/api.test.ts src/lib/__tests__/admin-resolution.test.ts
  src/lib/__tests__/admin-dashboard.test.ts
  src/lib/__tests__/dispute-submissions.test.ts
  src/lib/__tests__/resolution-stage.test.ts
  src/__tests__/resolution-card.test.tsx
  src/__tests__/market-query-states.test.ts
  src/__tests__/market-backroll.test.ts src/lib/__tests__/backroll-refresh.test.ts`.
- **Beyond 1,000 rows.** `supabase/tests/complete_totals.sql` checks tallies,
  participants, platform statistics and rankings on more rows than the API
  returns at once; no browser test seeds that many.
- **SQL first.** Settlement, payouts, refunds, eligibility and concurrency
  are proven in `supabase/tests/governance_*.sql` through
  `python scripts/db/test_migrations.py`, including real concurrent
  finalizers (`scripts/db/governance_concurrency.py`). The browser cannot
  show a duplicate payout; the harness can. For a change to settlement
  guards, locks or retries, also run the bounded model in the
  [verify-settlement skill](../../verify-settlement/SKILL.md), which checks
  every order of concurrent requests within its bounds.
- **Browser.** `pnpm e2e e2e/controls/market-detail.spec.ts
  e2e/resolutions/ e2e/controls/admin-pages.spec.ts e2e/admin-dashboard/
  e2e/error-toasts/resolution.spec.ts e2e/error-toasts/admin.spec.ts e2e/betting/backroll.spec.ts`.
- **Observable result.** In each state the market page shows exactly the
  controls AUTHZ_MATRIX.md section 6a lists for the viewer, and a refused
  action returns the status section 6d names through `apiAs`.

## Gotchas

- The dispute card refresh test in `e2e/resolutions/stages.spec.ts` replays
  the tally from before a real vote once. Eligibility and the next tally use
  the live API. The component tests cover both response orders on both screens.
- Closing a market fills `resolution_window_end` in SQL, so a proposal carries
  an old community window beside its later `dispute_deadline`. A card reads the
  stage from `status` and `proposed_outcome` (`resolutionStage`), never from
  which timestamp is set; `e2e/resolutions/` ages that window on purpose.

- Closing, resolving and escalating in `marketIn` are direct writes, because
  no user API does them. Assert the next step through the UI or API.
- Market and admin reads apply due transitions, so opening a page can move a
  market past a deadline. Seed deadlines well clear of the test's duration.
- `RESOLUTION_WINDOW_EXPIRED` in `error-toasts/resolution.spec.ts` is a
  canned response; the real routes settle an expired window first.
- Never edit a settled outcome directly to set up a test. Use the
  dual-track path ([CONTRIBUTING.md section 4](../../../../CONTRIBUTING.md#4-rules-enforced-in-review)).
