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

- Open `/markets`, then choose a topic or the sort icon.
- Choose a market card, or open `/markets/<slug>` directly.
- On an open market, enter an amount and choose `Yes` or `No`.
- Choose the `Create Market` link on `/markets` (signed in).

## Driving it with Playwright

Preconditions: baseline from the [index](README.md); an open market seeded
by `admin`, so the `user` fixture is not its creator.

- **Source.** `backend/routers/markets.py`, `backend/routers/bets.py`,
  `backend/schemas/bet.py`, `backend/rpc_errors.py`,
  `backend/services/market_slugs.py`, `backend/market_linter.py`;
  `frontend/src/app/markets/`, `frontend/src/components/bet-form.tsx`,
  `frontend/src/lib/query/mutations/bets.ts`, `frontend/src/lib/query/optimistic.ts` (who owns each optimistic change when mutations overlap),
  `frontend/src/lib/query/mutations/markets.ts`,
  `frontend/src/lib/query/queries/markets.ts`; browsing:
  `frontend/src/components/hottest-market.tsx`,
  `frontend/src/components/market-card.tsx`,
  `frontend/src/components/market-outcomes.tsx`,
  `frontend/src/components/probability-chart.tsx`,
  `frontend/src/components/close-countdown.tsx`,
  `frontend/src/components/fire-icon.tsx`,
  `frontend/src/components/trending-markets.tsx`,
  `frontend/src/lib/market-paths.ts`, `frontend/src/lib/filter-paths.ts`;
  topics: `frontend/src/components/category-chip.tsx`,
  `frontend/src/components/category-filter.tsx`,
  `frontend/src/components/category-picker.tsx`,
  `frontend/src/components/market-topic-badges.tsx`,
  `frontend/src/components/topic-menu.tsx`, `frontend/src/lib/constants.ts`;
  proposals: `frontend/src/lib/market-form.ts`,
  `frontend/src/lib/datetime.ts` (close time in the selected zone),
  `frontend/src/lib/market-guidelines.ts`,
  `frontend/src/components/guidelines-reference.tsx`; the `place_bet`
  function in `supabase/migrations/`.
- **Fixtures.** `seedMarket({ status, creatorRole })`, `seedBet(market, { role,
  side, amount })`, `getBalance(role)`, `apiAs`; `support/market-wizard.ts`
  for the create form and `support/filter-paths.ts`,
  `support/section-filters.ts` for filters.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_market_errors.py
  tests/test_market_schema_validation.py tests/test_market_slugs.py
  tests/test_market_privacy.py tests/test_market_limit_parity.py
  tests/test_trending_markets.py tests/test_bet_error_reasons.py
  tests/test_row_limits.py`. From `frontend/`: `pnpm exec vitest run
  src/lib/__tests__/market-form.test.ts src/lib/__tests__/market-paths.test.ts
  src/lib/__tests__/market-sort.test.ts src/lib/__tests__/filter-paths.test.ts src/lib/__tests__/overlapping-writes.test.ts`.
- **SQL.** `supabase/tests/application.sql`, `supabase/tests/bet_error_reasons.sql`,
  `supabase/tests/market_privacy.sql`, `supabase/tests/market_slugs.sql` and
  `supabase/tests/complete_totals.sql` (rankings) through the migration harness.
- **Browser.** `pnpm e2e e2e/betting/ e2e/error-toasts/bets.spec.ts
  e2e/market-paths/ e2e/filter-paths/markets.spec.ts
  e2e/section-filters/markets.spec.ts e2e/trending/ e2e/market-guidelines/
  e2e/controls/market-detail.spec.ts e2e/close-time/`.
- **Observable result.** `e2e/betting/place-bet.spec.ts`: after a 25-coin YES
  bet the page shows `Placed 25 on YES!`, the navbar link is named
  `Coin balance: 975 Tartan Coins` and the Yes Pool reads `25`. The stored
  balance is 975, `GET /api/markets/<id>/bets` lists the bet for the fixture
  user, and a reload shows the same balance and pool. `e2e/close-time/close-time.spec.ts`: on the next US spring-forward Sunday, 02:30 in the New York zone is refused beside the field and sends nothing; on the next fall-back Sunday, 01:30 names both offsets and the request carries the first, the instant the preview prints; on a fixed-offset day the preview and request follow a zone switch. `e2e/betting/backroll.spec.ts`: after a backroll of the admin's own 10-coin bet, without a reload, the navbar balance rises by 10, Recent activity reads `No activity yet.`, and back on Portfolio the position is gone and Transaction History lists the `Payout`.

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
