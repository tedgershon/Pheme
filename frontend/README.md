# Pheme frontend

Next.js App Router application with Supabase sessions, TanStack Query API data,
Zustand UI state and Biome formatting/linting.

## Setup

Follow [local development and verification](../docs/LOCAL_DEVELOPMENT.md#set-up-a-fresh-clone)
to install dependencies.
[Manual development](../docs/LOCAL_DEVELOPMENT.md#manual-development) writes
`.env.local` for the local stack; then run `pnpm dev` from this directory. For
another Supabase project, copy `.env.local.example` to `.env.local`.

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the
same Supabase project used by the backend. Set `NEXT_PUBLIC_API_URL` to the API origin (locally `http://localhost:8000`). Missing service configuration displays an unavailable state. A configured app supports guest browsing. Keep the service-role key on the backend.

Open `http://localhost:3000` with the backend running separately.
Configure the Supabase auth provider and allowed callback URL for
`/sign-in/callback` on the frontend origin.

## Code layout

- `src/app/`: routes and server/client page components.
- `src/components/`: reusable UI.
- `src/features/<name>/`: a behavior's UI, data operations, rules and their unit
  tests, when they change together or several screens use them: `daily-claim/`,
  `notifications/`, `contact/`, `profile/`, `streaks/`, `role-preview/`,
  `navigation/`, `rewards/`, `leaderboard/`, `portfolio/`, `market-topics/`,
  `markets/`, `market-proposals/`, `betting/`, `resolution/`,
  `market-backroll/` and `admin/` (`dashboard/`, `proposal-review/`,
  `resolution/`, `user-directory/` and the shared market status badges). Route
  files and server prefetching stay in `src/app/`.
- `src/lib/api.ts`: API client and safe error parsing.
- `src/lib/SessionProvider.tsx`: session shell and guest sentinel.
- `src/lib/query/`: query keys, invalidators, the query client and `meQuery`.
  A feature's other query options and mutations live in its folder.
- `src/lib/server/`: modules that run only on the server; see
  [Server-only boundary](#server-only-boundary).
- `src/proxy.ts`: Supabase session-cookie refresh and server-side page gates.

The proxy verifies identity with Supabase Auth `getUser()` before rendering
protected pages. Confirmed anonymous visitors go to `/sign-in?next=<path>` from `/markets/create`, `/portfolio`, `/profile`
and `/rewards`, and to `/` from `/admin` and its descendants. Admin pages load
the verified user's role from `profiles`; `/admin/users` requires `super_admin`,
and other admin pages accept `admin` or `super_admin`. Unavailable authentication or required role lookups return a temporary service error. Signed-in visitors to `/sign-in` go to its `next` path or `/`;
`/sign-in/callback` remains accessible for OAuth. Refreshed/deleted session cookies survive redirects.

API authorization still applies independently. Role preview does not change
the database role or grant page access. An admin or super admin can select the
"View as user" eye icon beside the notification bell to see the UI as a
regular user and select it again to return; a bar under the navbar on every
page shows the preview is on until hidden, and returns each time the preview is
turned on. The preview is in-memory client state
(`src/lib/stores/uiStore.ts`, applied in `useMe()`): it changes only the
rendered role, never the identity or any API request, and a reload or
sign-out ends it. See AUTHZ_MATRIX.md section 2.

Use `IconTooltip` (`src/components/ui/tooltip.tsx`) to explain a compact
indicator or icon-only control. In the navbar, the streak explains the day
count and the bell identifies Notifications. Both show their labels on hover
and keyboard focus. The label stays visible when the pointer moves onto it.
Escape dismisses it, and a touch tap activates the control directly.
Give the trigger its own accessible name and omit the HTML `title`.

Use existing query keys/invalidators after mutations. The resolutions list
and notification unread count poll; Redis/WebSocket synchronization remains
a proposed extension.

## Market chart data

The probability charts on Home, Markets and market detail are built in the
browser from a market's 50 most recent bets. `betsForMarketQuery`
(`src/features/betting/queries.ts`) asks for those 50 by default, so the three
screens, the detail page's server prefetch and the refresh after a bet share
one cache entry, and a chart draws at most 50 points. Market detail's Recent
activity reads the same entry. Pass `limit` and `offset` for other pages of the
feed. The API lists bets newest first, with ties broken by ID, and a chart
draws that order reversed.

A chart of a market's full history must not page through this feed. Aggregate
on the server, return a capped series of chart-ready points, and specify and
test that cap when adding the feature.

## Server-only boundary

Put a module under `src/lib/server/` when it must never run in the browser: it
reads cookies, calls `next/headers` or holds a secret. Start every runtime
module there with `import "server-only";`. Next.js then fails `next build` when
any Client Component imports it, directly or through a helper or re-export.
Type-only imports (`import type`, `import { type X }`) are erased before
bundling and stay legal, so wire types and browser-safe query definitions can be
shared. Route handlers, layouts and pages keep the paths Next.js requires and
may import from `src/lib/server/`. Put a helper that both environments use, such
as `src/lib/supabase-fetch.ts`, outside the directory.

```text
allowed    src/app/layout.tsx (Server Component)
             -> @/lib/server/supabase-server -> next/headers
forbidden  src/app/markets/markets-client.tsx ("use client")
             -> @/lib/server/supabase-server, directly or through a re-export
             => next build fails: You're importing a component that needs "server-only"
```

The Markets route shows the supported split: its Server Component
(`src/app/markets/markets-view.tsx`) prefetches `fullMarketsQuery` and renders
`MarketsClient`, which calls `useQuery` with the same options and key to refresh
the data in the browser.

- `pnpm check:server-only` names each file under `src/lib/server/` that lacks a
  side-effect `import "server-only"`. A comment or string does not count.
  Declaration files, type-only files and tests are exempt. CI runs it.
- `pnpm build` enforces the client boundary for the whole app.
- `pnpm check:server-boundary` builds three small apps in `.next-e2e/server-only/`
  and checks that the diagnostic above appears for a Client Component that
  imports a marked helper directly or through a re-export, and that a Server
  Component passing the helper's value as a prop builds. It takes under a minute
  and runs in CI. Run it after changing Next.js, `server-only` or the script.
- A unit test that imports a marked module must first call
  `vi.mock("server-only", () => ({}))`; the package throws outside a Server
  Component.

## Checks

```sh
pnpm lint
pnpm check:server-only
pnpm exec tsc --noEmit
pnpm test
pnpm build
pnpm check:server-boundary
```

`pnpm format` runs Biome formatting. `pnpm test` runs Vitest unit tests.

## Running e2e tests

The Playwright suite in `e2e/` signs in real accounts and writes markets, bets
and balances, so it only runs against the disposable local Docker Supabase
stack and refuses any other Supabase URL. Its servers get the local stack's
URL and keys (and empty Sentry DSNs) through environment variables, which take
precedence over `.env.local` and `backend/.env`. You do not need to switch those
files away from the hosted project.

[Set up the checkout](../docs/LOCAL_DEVELOPMENT.md#set-up-a-fresh-clone). From the
repository root, `npm run test:e2e -- e2e/<folder>/` and
`npm run test:e2e:prod -- e2e/<folder>/` start a disposable project, run
the suite as `pnpm e2e` or `pnpm e2e:prod` below would with it selected, and
delete it after a pass
([live browser tests](../docs/LOCAL_DEVELOPMENT.md#live-browser-tests)). To run
the commands below yourself,
[start a disposable project by hand](../docs/LOCAL_DEVELOPMENT.md#step-by-step)
and keep `SUPABASE_PROJECT_ID` set to it. From this directory:

```sh
pnpm e2e                          # all browser tests
pnpm e2e:prod                     # all browser tests on a production build, as in CI
pnpm e2e e2e/page-gating/         # one directory or file
pnpm e2e:ui                       # Playwright UI mode, to step through tests
pnpm e2e:debug                    # headed, with the inspector
```

`pnpm e2e` reads the local stack's keys from `supabase status`, then starts its
own backend on port 8100 and frontend (`next dev`) on port 3100 with those
keys, and stops them when the run ends. An occupied managed port causes
startup to fail. To run against a second local stack concurrently, give it
different app ports via `E2E_FRONTEND_PORT` and `E2E_API_URL`. Before any test,
the suite checks that the backend accepts a local session and allows the
frontend's origin (CORS). Your usual dev servers on 3000/8000 can keep running
against the hosted project. The frontend server
builds into a stack-specific directory under `.next-e2e/` so it can run
alongside a different test stack or `pnpm dev`. It uses
`../.venv` for Python; set `E2E_PYTHON` to use another interpreter. If a
disposable project predates recent migrations, stop it and start a new one.

Playwright claims the Docker project serving the local API port before probing
servers or provisioning accounts. It rechecks which project serves the API
port under the claim and refuses a port that changed projects during startup.
Managed servers report readiness from their own startup logs. Pages send
their API requests, and Supabase requests other than reads, through their
worker, which waits for each response even after the page aborts the request
or closes. Each worker confirms completion after fixture cleanup, once every
such request and fixture write has answered; it waits at most the test
timeout and lists what it is waiting for. The runner waits for interrupted
fixture setup to settle before releasing its claim. If a writer disappears
or a write loses its response, the claim requires manual recovery because
the service may still be applying the write. The run then stops its
remaining tests and names the ownership container. A request refused before
it was sent, such as one to a stopped backend, needs no recovery. A second
run on the same project reports the holder and exits. Windows, WSL, other
clones and the migration harness on port 55321 use the same engine-wide
claim. A command-line run
releases the project after teardown, before serving its HTML report. In UI
mode the runner holds it until the session closes. See [MIGRATIONS.md](../docs/MIGRATIONS.md#reproducible-verification)
for the first-use image pull and recovery.

`pnpm e2e:prod` does the same with a production build: it runs `next build`
into the stack's directory under `.next-e2e/` with local keys, then starts
the production server on port 3100 by default.
The build takes a few minutes. Run it before opening a PR that touches what
pages render; the session-token checks in `e2e/hygiene/` skip on `next dev`
and run here and in CI. `pnpm e2e:prod` rejects a dev server during setup,
including with an external `PLAYWRIGHT_BASE_URL` or a test filter that excludes
the hygiene suite. `E2E_REQUIRE_PRODUCTION=1` enables the same check and CI
sets it. Setup reads `/api/build-mode` without rendering an application
page or contacting the backend. Use a frontend from this checkout when
supplying your own server. `pnpm e2e` still skips them on a
dev server, managed or your own. It never reuses a frontend on port 3100, since
that could be a dev server or an older build; stop it first. Arguments pass
through as with `pnpm e2e`, for example `pnpm e2e:prod e2e/hygiene/`.

To test servers you started yourself, set `PLAYWRIGHT_BASE_URL` and
`E2E_API_URL`; both must use the local stack. CI does this with a production
build. Your backend then reads `backend/.env`; managed servers set the test
mailbox themselves. For the contact tests, export the `CONTACT_*` values that
`playwright.config.mts` gives the managed backend, which override the file
without changing it. `python scripts/configure_local_env.py --mail mailpit`
also works, but it replaces every `contact_*` value in `backend/.env`,
including a custom SMTP password. Every invocation, including one with `CI=1`,
keeps traces, screenshots and video in its own directory under `test-results/`
and an HTML report under `playwright-report/`. Open one with
`pnpm exec playwright show-report playwright-report/<run-id>`. Setting
`PLAYWRIGHT_HTML_OUTPUT_DIR` changes the parent directory. Playwright's
`--last-failed` uses the latest completed run for the selected Supabase port
that started a worker. Contention and startup failures preserve the previous
selection. Keep that run's directory in `test-results/` until you finish retrying.
Playwright empties an `--output` directory before the run can claim the
stack. The suite refuses output paths that overlap `test-results/` or the
HTML report directory, including paths through symlinks and junctions.
A directory elsewhere belongs to that one run: Playwright empties it at
startup, and `--last-failed` with it reads only its own `.last-run.json`.
Playwright also writes to the file selected by `--last-failed-file` or
`PLAYWRIGHT_LAST_RUN_OUTPUT_FILE`. Choose a private file outside those
protected directories.

A test's own `page.route()` handler decides first. `route.fulfill()` and
`route.abort()` never reach the server; `route.continue()` and `route.fetch()`
send through the worker like any other request. The worker also tracks
contexts created by the `browser` fixture, `context.request`, Playwright's
`request` fixture and Mailpit cleanup. Use `apiAs` for fixture API calls.
Playwright can answer CORS preflights for routed requests. Global setup
therefore checks the backend directly with OPTIONS for the API methods,
authorization header and JSON content type used by the app.
Playwright also guards the managed Next.js server's own fetches, including
account checks and market prefetches. A server you start yourself does not
inherit this guard. Use managed servers when sharing a Docker engine with
other verification clients. See [MIGRATIONS.md](../docs/MIGRATIONS.md#reproducible-verification).

Write tests with the fixtures from `e2e/fixtures.ts`. Import `test` and
`expect` from there:

- `signInAs(role)` adds a real Supabase session for `user`, `admin` or
  `super_admin` as the app's SSR cookies. It does not navigate.
- `signOut()` removes the session cookies and storage.
- `seedMarket(opts)` inserts a market (default: open, created by `admin`).
- `seedBet(market, { role, side, amount })` places a bet through the API, so
  balances, pools and the ledger change transactionally.
- `setBalance(role, amount)` and `getBalance(role)` write and read a fixture
  balance directly.
- `apiAs(caller, method, path, body?)` calls the API as a fixture account or
  `"anon"` and returns `{ status, body }` without throwing, for setup steps and
  rejection checks.
- `accessTokenFor(role)` returns a fixture account's access token, for tests
  that send a browser request as a different account.
- `resetDailyClaim(role)` deletes that account's daily-claim ledger rows so it
  can claim again. Claims made during a test are removed afterwards.
- The daily claim popup is marked as already seen for the day, so it does not
  cover the page under test. A test of the popup sets
  `test.use({ claimPopup: "live" })` to let it open as it would for a user.

Global setup creates or repairs the three fixture accounts. They use the same
UUIDs as the backend API fixtures (`backend/tests/fixture_identities.json`).
After each test, the fixtures delete the markets it seeded and their dependent
rows, and restore the fixture balances. Tests run one at a time because they
share these accounts, and the claim above keeps other runs off them.
`seedMarket`, `setBalance` and the role setup are direct service-role writes
for test setup only. Assert balance effects through `seedBet` or the UI.

Render safe messages from `parseApiError(error, fallback)`; do not expose
raw backend response bodies. See [OBSERVABILITY.md](../docs/OBSERVABILITY.md)
for the error contract and Sentry configuration, and
[AUTHZ_MATRIX.md](../docs/AUTHZ_MATRIX.md) for page/control policy.

`pnpm e2e e2e/page-gating/` checks every page gate and `pnpm e2e e2e/controls/`
every section 6 control against the local stack (see
[e2e/README.md](e2e/README.md)). To smoke-test page gates by hand against
another deployment, with the frontend and backend running:

1. In a signed-out/private browser window, visit `/markets/create`, `/portfolio`,
   `/profile` and `/rewards`. Each should return HTTP 307 to `/sign-in` before any
   protected content renders. `/admin`, `/admin/review`, `/admin/stats` and
   `/admin/users` should return 307 to `/`. Use the Network panel with Preserve
   log enabled to inspect the initial response and `Location` header.
2. Sign in as a regular user. Member pages should render, `/sign-in` should redirect
   to `/`, and admin pages should redirect to `/`. Verify the market form still
   accepts input; avoid creating shared test data solely to test redirects.
3. With existing operator-approved accounts, confirm an admin can open the
   dashboard/review/stats pages but `/admin/users` redirects to `/`. A super admin
   can open `/admin/users`. Repeat using in-app links to check client navigation.
   Do not change hosted roles solely for this check.

Focused proxy tests use mocked Auth/profile responses and real Next.js request,
response and matcher utilities. The browser page-gating suite checks the same
gates end to end; neither replaces a real OAuth smoke test.
