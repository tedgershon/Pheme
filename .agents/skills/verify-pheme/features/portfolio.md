# Portfolio

A signed-in user sees their positions, grouped by market with stakes totaled
by side, their transaction history and the markets they proposed. Both lists
preview five entries, then page independently with their own filters. Only
the viewer's own data appears.

## Sub-features

- `portfolio-positions` groups bets by market and side, with filters and sort.
- `portfolio-ledger` lists transactions, filtered by type and date over the whole ledger and paged by the server.
- `portfolio-proposals` lists only the viewer's proposed markets.
- `portfolio-profile` shows recent positions on `/profile` without filters.

## How to get to it (user POV)

- Choose the coin balance in the navbar, or open `/portfolio`.
- Choose `Show more` under Positions or Transaction History, then a page number.
- Choose the filter icon beside either section heading.
- Open `/profile` for the recent positions preview.

## Driving it with Playwright

Preconditions: baseline from the [index](README.md). Make positions with
`seedBet`, which goes through the API so the ledger gains real rows.

- **Source.** `backend/routers/portfolio.py`; `frontend/src/app/portfolio/`,
  `frontend/src/features/portfolio/` (grouped positions and their filters,
  transaction history, the section paging both share, and the portfolio and
  proposed-market reads), `frontend/src/features/markets/market-sort.ts` (the
  sort orders Positions shares with Markets),
  `frontend/src/components/sort-icon.tsx`,
  `frontend/src/components/filter-popover.tsx`,
  `frontend/src/components/page-numbers.tsx`.
- **Fixtures.** `seedMarket`, `seedBet`, `signInAs`, `apiAs`;
  `support/section-filters.ts` to choose filters.
- **Fast checks.** From `backend/`: `python -m pytest tests/test_transaction_filters.py`
  and the portfolio cells in `tests/test_endpoint_matrix.py`. From
  `frontend/`: `pnpm exec vitest run src/features/portfolio/
  src/lib/__tests__/market-sort.test.ts`.
- **Browser.** `pnpm e2e e2e/portfolio-pages/ e2e/section-filters/portfolio.spec.ts
  e2e/controls/portfolio.spec.ts e2e/profile/overview.spec.ts`.
- **Observable result.** After two `seedBet` calls on one market, Portfolio
  shows one row for that market with each side's total, and
  `apiAs("user", "GET", "/api/portfolio")` returns the same bets.
  `controls/portfolio.spec.ts` shows that another account's proposals never
  appear in the page or its API responses.

## Gotchas

- `portfolio-pages/pages.spec.ts` mocks the ledger responses to reach 60
  and 61 entries. Its ledger results prove paging in the page, not the
  backend query; `test_transaction_filters.py` covers that.
- The Positions filter applies at once; Clear leaves the pop-up open.
- The profile preview has no filters. Do not count it as filter coverage.
