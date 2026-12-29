# Markets and bets

Signed-in users propose markets, browse and filter them by topic and order,
open a market at `/markets/<slug>` and bet Tartan Coins on YES or NO. A bet
lowers the bettor's balance and raises the side's pool in one database
transaction.

## Sub-features

- `markets-create` submits a proposal through the Create Market wizard for admin review.
- `markets-browse` lists markets by topic, order and shareable filter path, with Trending first.
- `markets-detail` opens a market by slug and redirects old `/markets/<uuid>` links.
- `bets-place` places a YES or NO bet from the market page.
- `bets-refused` shows the backend's message when a bet is refused.

## How to get to it (user POV)

- Open `/markets` and check that All shows the six largest Yes and No pools
  first, followed by the remaining open markets newest first. Choose a topic
  or the sort icon. Clear restores the default order for the selected topic.
- Pending resolution cards show Proposed Yes or Proposed No for proposals and
  Community Resolution for a community vote.
- Choose a market card, or open `/markets/<slug>` directly.
- On an open market, enter an amount and choose `Yes` or `No`.
- Choose the `Create Market` link on `/markets` (signed in).

## Driving it with Playwright

Preconditions: baseline from the [index](README.md); an open market seeded
by `admin`, so the `user` fixture is not its creator.

- **Source.** `backend/routers/markets.py`, `backend/routers/bets.py`,
  `backend/schemas/bet.py`, `backend/rpc_errors.py`,
  `backend/services/market_slugs.py`, `backend/market_linter.py`;
  `frontend/src/app/markets/`; betting: `frontend/src/features/betting/`
  (the betting panel and form, Recent activity, the price history, the bet
  history read and the bet mutation),
  `frontend/src/features/resolution/use-market-resolution.ts` (refreshes the
  market page controls at the betting deadline),
  `frontend/src/lib/query/optimistic.ts` (who owns each optimistic change when
  mutations overlap); browsing:
  `frontend/src/features/markets/` (cards, charts, the Trending and Newest
  panels, sections, sort, market reads and the pool model),
  `frontend/src/components/sort-icon.tsx`,
  `frontend/src/lib/market-paths.ts`, `frontend/src/lib/filter-paths.ts`;
  topics: `frontend/src/features/market-topics/`;
  proposals: `frontend/src/features/market-proposals/` (the wizard, its form
  rules and limits, and the approval guidelines),
  `frontend/src/app/market-guidelines/page.tsx`,
  `frontend/src/lib/datetime.ts` (close time in the selected zone); the `place_bet` and
  `trending_market_ids` functions in `supabase/migrations/`.
- **Fixtures.** `seedMarket({ status, creatorRole })`, `seedBet(market, { role,
  side, amount })`, `getBalance(role)`, `apiAs`; `support/market-wizard.ts`
  for the create form and `support/filter-paths.ts`,
  `support/section-filters.ts` for filters.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_market_errors.py
  tests/test_market_schema_validation.py tests/test_market_slugs.py
  tests/test_market_privacy.py tests/test_market_limit_parity.py
  tests/test_trending_markets.py tests/test_bet_error_reasons.py
  tests/test_row_limits.py tests/test_bets_ordering.py`. From `frontend/`: `pnpm exec vitest run
  src/features/markets/ src/features/market-topics/ src/features/market-proposals/
  src/__tests__/recent-bets-window.test.tsx
  src/__tests__/filter-routes.test.tsx src/__tests__/market-slug-page.test.tsx
  src/__tests__/market-query-states.test.ts src/lib/__tests__/market-paths.test.ts
  src/lib/__tests__/market-sort.test.ts src/lib/__tests__/filter-paths.test.ts src/lib/__tests__/overlapping-writes.test.ts`.
- **SQL.** `supabase/tests/application.sql`, `supabase/tests/bet_error_reasons.sql`,
  `supabase/tests/market_privacy.sql`, `supabase/tests/market_slugs.sql` and
  `supabase/tests/complete_totals.sql` (rankings) through the migration harness.
- **Browser.** `pnpm e2e e2e/betting/ e2e/error-toasts/bets.spec.ts
  e2e/market-paths/ e2e/filter-paths/markets.spec.ts
  e2e/section-filters/markets.spec.ts e2e/trending/ e2e/market-guidelines/
  e2e/controls/market-categories.spec.ts e2e/error-toasts/validation.spec.ts
  e2e/controls/market-detail.spec.ts e2e/close-time/`.
- **Observable result.** `e2e/betting/place-bet.spec.ts`: after a 25-coin YES
  bet the page shows `Placed 25 on YES!`, the navbar link is named
  `Coin balance: 975 Tartan Coins` and the Yes Pool reads `25`. The stored
  balance is 975, `GET /api/markets/<id>/bets` lists the bet for the fixture
  user, and a reload shows the same balance and pool. `e2e/close-time/close-time.spec.ts`: the wizard rejects a skipped New York time. Switching a repeated 01:30 from New York to Los Angeles updates the preview from 05:30 to 08:30 UTC, and the request sends 08:30 UTC. `e2e/betting/backroll.spec.ts`: after a backroll of the admin's own 10-coin bet, without a reload, the navbar balance rises by 10, Recent activity reads `No activity yet.`, and back on Portfolio the position is gone and Transaction History lists the `Payout`.
- **Trending.** `e2e/trending/fallback.spec.ts` puts an older market with two
  recent bettors ahead of a newer one with a single larger stake.
  `supabase/tests/complete_totals.sql` checks the 24-hour window and tie-breaks.
- **Chart window.** `e2e/trending/chart-window.spec.ts`: with 600 synthetic
  bets on each of two markets, the Trending chart draws 50 points for each and
  every read is `?limit=50`.
- **Betting deadline.** In `e2e/controls/market-detail.spec.ts`, advancing the
  browser clock past `close_at` removes the amount field and shows the closed
  market notice without a reload.

## Gotchas

- The bet form updates the balance and pool optimistically. Assert the
  response status and a reload, not only the first repaint.
- A creator cannot bet on their own market; seed with `creatorRole: "admin"`
  when betting as `user`.
- `BET_INVALID_AMOUNT` in `error-toasts/bets.spec.ts` is a canned response:
  the request schema refuses a zero, negative or non-finite amount with a 422
  field error before the database function, so the API never reaches
  `bet.invalid_amount`.
- The API maps `place_bet` refusals by their `pheme.reason=` detail, not their
  message ([OBSERVABILITY.md](../../../../docs/OBSERVABILITY.md#database-error-reasons)).
  A backend run against a database without migration `20261219000000` answers
  every refused bet with a 500, so migrate first.
- Market filters live in the path. A test that changes topic or order also
  changes the URL; assert both.
