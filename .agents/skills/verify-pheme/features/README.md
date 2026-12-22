# Pheme verification map

The maintained source for proving user-facing behavior of Pheme. Find the
changed area below, then follow its file. Each file names the source that
implements the area, the fixtures that set it up, the fast checks to run
first, the browser folders that drive it and the result that proves it.

This map points at the detailed indexes instead of copying them:

- [frontend/e2e/README.md](../../../../frontend/e2e/README.md) lists what each
  browser folder covers.
- [AUTHZ_MATRIX.md](../../../../docs/AUTHZ_MATRIX.md) is the authorization
  policy: section 5 pages, section 6 controls, section 7 API cells.
- [MARKET_LIFECYCLE.md](../../../../docs/MARKET_LIFECYCLE.md) is the market
  status decision tree.

## Baseline preconditions

- A disposable stack is up and fully migrated, and `pnpm e2e e2e/smoke/`
  passes from `frontend/` ([SKILL.md sections 5 and 6](../SKILL.md#5-launch-a-disposable-stack)).
- The fixture accounts are `user`, `admin` and `super_admin`, with Andrew IDs
  `test-user`, `test-admin` and `test-super-admin` and a 1,000-coin balance
  after each test.
- A signed-out visitor is a browser with no `signInAs` call.

## Driving conventions

- Run backend fast checks (`python -m pytest ...`) with the root `.venv`
  active in that same shell, and confirm the interpreter as in
  [SKILL.md section 3](../SKILL.md#3-set-up-a-checkout-once).
- Import `test` and `expect` from `frontend/e2e/fixtures.ts` (or from
  `controls/market-states.ts` when a test needs `marketIn`).
- Prefer roles and accessible names: `getByRole("button", { name: ... })`,
  `getByRole("link", { name: "Coin balance: 975 Tartan Coins" })`.
- Wait for text that only renders once the page knows the viewer before
  asserting that something is hidden; clicks before hydration can be lost
  (`actAndAwaitResponse` retries until the request goes out).
- `seedMarket`, `setBalance` and `marketIn`'s state changes write directly
  for setup. Prove balance and pool effects through the UI, `seedBet` or the
  API.

## Proof and skip reporting

- Pair each user action with the visible result and one stored or API
  result (`apiAs`, `getBalance`, or a reload).
- Name the mode: `pnpm e2e` (dev server) or `pnpm e2e:prod` (production).
- Report skipped tests and mocked responses as such. Do not report a check
  from another area, or a skipped production-only test, as this area's proof.

## Feature entry contract

Each file starts with an H1 and one paragraph of user-visible behavior, then
exactly these H2 sections: `Sub-features`, `How to get to it (user POV)`,
`Driving it with Playwright` (preconditions, source, fixtures, fast checks,
browser folders and the observable result) and `Gotchas`.

Cite each file and folder in backticks, either from the repository root or
from the folder its command runs in (`frontend/`, `backend/`, or
`frontend/e2e/` for fixtures). Cite the modules that implement the area, not
only its pages: its components, `frontend/src/lib/` modules, queries and
mutations. The feature folders of #207 name them.
`python scripts/skill_upkeep.py check` resolves every citation and fails on
one that no longer exists. `changes` maps source changes to the files that
cite them and lists changed source files that no feature cites. The
[upkeep procedure](../UPKEEP.md) uses both and records each file's status.
Add a new feature file to the table below and to that record.

## Features

| Area | File | Browser folders |
| --- | --- | --- |
| Session, roles and account | [session-roles.md](session-roles.md) | `smoke/`, `page-gating/`, `controls/`, `admin-users/`, `profile/` |
| Markets and bets | [markets-bets.md](markets-bets.md) | `betting/`, `close-time/`, `market-paths/`, `filter-paths/`, `section-filters/`, `trending/`, `market-guidelines/` |
| Governance: resolution, disputes, voting, admin review | [governance.md](governance.md) | `controls/`, `admin-dashboard/`, `error-toasts/` |
| Wallet and rewards | [wallet-rewards.md](wallet-rewards.md) | `daily-claim/`, `rewards/`, `leaderboard/` |
| Portfolio | [portfolio.md](portfolio.md) | `portfolio-pages/`, `section-filters/`, `controls/portfolio.spec.ts` |
| Notifications | [notifications.md](notifications.md) | `notifications/` |
| Contact | [contact.md](contact.md) | `contact/` |

Cross-cutting folders: `error-toasts/` (the message for each reachable
`ErrorCode`), `hygiene/` (no tokens, other accounts' Andrew IDs or raw errors
in the page), `screen-sizes/` and `tooltips/`. Run `error-toasts/` and
`hygiene/` when a change adds an error path or renders account data.

## Non-browser changes

- **SQL, migrations and RPCs** in any area: `python scripts/db/test_migrations.py`
  from the root. It runs every file in `supabase/tests/` on the disposable
  `pheme-migrations` project. Add a browser run only when the page shows the
  changed result.
- **Docs only:** `git diff --check`, every changed link, and each claim
  against its source. No runtime test.
