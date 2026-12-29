# Browser tests

Playwright tests against the disposable local Supabase stack. Setup, commands
and the fixtures (`signInAs`, `seedMarket`, `seedBet` and others) are described
in [frontend/README.md](../README.md#running-e2e-tests).

- `fixtures.ts`, `global-setup.ts`, `support/`: harness and fixtures.
- `smoke/`: one test per fixture.
- `betting/`: a YES bet from the market page: the success note, navbar
  balance and Yes Pool update, the stored balance and the public bet list
  hold it, and a reload shows the same. A backroll of the admin's own bet
  (#228) updates the navbar balance and Recent activity, and back on
  Portfolio the position and the refund in Transaction History, without a
  reload. The refresh after a refused backroll is in
  `error-toasts/admin.spec.ts`.
- `close-time/`: the wizard rejects a skipped time, updates a repeated time
  after a zone change and sends the UTC instant shown in the preview (#235).
  The conversion and picker boundaries are in
  `src/features/market-proposals/market-form.test.ts`.
- `page-gating/`: [AUTHZ_MATRIX.md](../../docs/AUTHZ_MATRIX.md) section 5.
- `controls/`: AUTHZ_MATRIX.md section 6 (control visibility), plus the
  portfolio isolation check (section 7g).
- `daily-claim/`: the daily claim popup (#146, #183). `popup.spec.ts`: its
  single close control, a dismissal that lasts the Eastern day across
  navigation and a reopened tab, the banner's manual reopen, and its return
  after Eastern midnight in a browser outside Eastern time. `claim-states.spec.ts`:
  what each balance offers, the view after a claim and the disabled states.
  `profile-save.spec.ts`: a profile save never opens it, even when the save's
  response carries the old claim defaults. A live API check verifies that
  both profile saves preserve the wallet, daily claim and streak. Response
  fields are checked in `backend/tests/test_profile_save_contract.py`.
  The Eastern date and its rollover are checked in
  `src/lib/__tests__/first-visit-today.test.ts`.
- `resolutions/`: a proposal's deadline, concern link and zero community-vote
  requests with an old community window left in place. Home shows the proposal
  deadline and market detail closes the concern form at expiry. Community and
  dispute cards send votes to their own endpoints, with dispute eligibility
  enforced and the reward described for community settlement. Replaying a
  pre-vote tally once checks that the dispute card refreshes outdated counts.
- `error-toasts/`: the message a user sees for each reachable `ErrorCode`.
- `filter-paths/`: the shareable Markets and Leaderboard filter paths (#133):
  every topic and period, deep links, reloads, and Back and Forward.
- `section-filters/`: the sort icon on Markets and the filter icons on Positions
  and Transaction History (#169): the six most popular open markets first on
  All, the newest remaining cards, Size sorting and Clear, every Markets order
  within a topic, a shared sort link, each sort tile alternating its two orders
  without moving, the
  Markets icon showing the order in effect, Positions choices applying at once
  by mouse and keyboard with Clear leaving the pop-up open, Portfolio positions
  filtered and ordered while the profile preview has no filter, a daily claim
  found by type and date and on page 4, behind the first 50 transactions, and half-typed or
  reversed dates leaving that list alone. Use the helpers in
  `support/section-filters.ts` to choose filters in other tests.
- `portfolio-pages/`: the Positions and Transaction History previews and pages
  on Portfolio (#184): five-entry previews, Show more and Show less, 11 markets
  with repeated bets on one, 61 and 60 ledger entries (a full last page), one
  page and none, independent pages and filter resets, focus kept on a disabled
  page button, and a failed page told apart from the end of history. The
  ledger is mocked; its server-side paging through tied times is in
  `backend/tests/test_transaction_filters.py`.
- `leaderboard/` checks cached Previous and Next navigation (each shown only
  where it leads somewhere, with focus kept on a page button), a tie across the
  page break, the signed-in student's row, filter reset, and a podium-only board.
  The page-size and pin-distance cases live in
  `src/features/leaderboard/points-page.test.ts`.
- `market-paths/`: market pages at `/markets/<slug>` (#138): duplicate,
  reserved and letterless titles, direct navigation, and redirects from
  `/markets/<uuid>` links under the market visibility rules.
- `trending/` checks that two recent bettors on an older market outrank
  a single larger stake on a new one. It also checks the carousel's fallback
  to older open markets by pool (four at most), then to the newest
  public markets with their actual status, the empty message only when no
  market is publicly listed, and a failed request kept apart from that message.
  `chart-window.spec.ts` (#209) switches the carousel between two markets with
  600 synthetic bets each: every read is the first page of 50 and each chart
  draws 50 points. `E2E_CHART_TRACE=4` also records a trace of each switch
  under a 4x CPU slowdown and prints its timings; use it with `pnpm e2e:prod`.
- `notifications/`: where a notification row leads (#182). Badge awards open
  Rewards by click, Enter and tap, including a stored award with no track,
  tier or market; a market notice opens its market and a system notice with
  no market stays plain text. An admin already reviewing one proposal can
  follow a notification to a newly submitted proposal on the same page.
  Following a row closes the menu. Delete removes only that row and keeps
  the menu open.
- `screen-sizes/`: common phone and tablet sizes (#204), listed in
  `devices.ts`. Every page, signed out, as a user and as a super admin, fits
  each device width with nothing past either edge. On short screens (phones
  held sideways), every control in the navbar menu, account menu, notification
  list, topic menu, filter pop-ups and daily claim popup can be scrolled into view. The navbar
  menu itself is covered in `controls/navbar-menu.spec.ts`.
- `tooltips/`: hover and keyboard-focus labels on icon-only controls (#149):
  the navbar visit streak, coin balance, bell, avatar and eye, the preview bar's Close
  button and the notification delete button, with a mouse (the label stays
  open under the pointer and a press on it does nothing), the keyboard
  (Escape hides the label without activating the control) and a touch tap (it
  performs the action and shows no label, checked on a control that stays on
  the page). The eye is checked as an admin; which roles see it is in
  `controls/global-nav.spec.ts`.
- `admin-users/`: Manage User Roles (#161): every account by Andrew ID A to Z
  on open, more than 20 accounts seeded out of order through the last row,
  filtering, Clear, promotion and demotion under a filter, and the list API's
  refusals for guests, users and admins.
- `admin-dashboard/`: queue links, the Voting filter, overdue and expired
  timers, the weekly activity default, activity updates after a deadline, and retrying failed refreshes. The admin control tests also follow a creator challenge to an admin proposal.
- `hygiene/`: no session token, other account's Andrew ID or raw error text in
  the rendered page. `andrew-ids.spec.ts` (#160) also checks rankings, public
  JSON and direct Supabase reads as a guest and a peer, username and display
  name presentation, concurrent username claims, the owner's locked Andrew ID,
  admin lookups, the first sign-in username step and the sign-in note.
- `profile/`: pointer, keyboard and touch access to the editor, explicit name
  and photo saves, recent positions, and badge selection, retry and removal.
  A photo save the API refuses (#228) leaves the saved photo and the stored
  files as they were, and its retry stores one new file or removes them all.
  A removed photo whose file Storage refuses to delete keeps Save Changes
  available, also after leaving the editor, and the next Save Changes deletes
  it. Deferred save overlaps, session changes, concurrent cleanup retries and
  abandoned avatar files are covered in `src/features/profile/profile-photo.test.ts`.
- `rewards/`: CMU tier names and artwork on Rewards, the leaderboard default
  after clearing a lower-tier selection, and badges on regular and pinned
  points rows, the podium, Top Climbers and Hot Streaks.
- `contact/`: the public contact form (#167). A signed-out request of each type
  reaches the local stack's test mailbox (`support/mailbox.ts`) with its type
  in the subject and the requester as Reply-To; the recipient address appears
  in no page, request or response. Also the deletion note, checks before
  sending, a retry after a failed delivery, the honeypot and a phone layout.
  `page-gating/policies.spec.ts` checks the policy copy and its links.
- `market-guidelines/`: the public approval guidelines (#190) for a signed-out
  visitor and on a phone, the step-one note on Create Market, keyboard access
  to its link with the draft kept after reading, and the reviewer reference on
  `/admin/review`.

## Page gating

`page-gating/matrix.ts` parses the section 5 table at run time. Each spec file
calls `describePage(route)` for its routes, which creates one `test.describe`
per route and one test per role (`anon`, `demo`, `user`, `admin`,
`super_admin`), checking exactly the cell in the document.

**Any new row in section 5 must come with a `describePage()` call in
`page-gating/`.** `coverage.spec.ts` fails when a row has no call or a call
names a route that has no row. Give the route a marker heading in `MARKERS`:
an `h1` only that page renders, not the shared shell. A pattern row such as
`/markets/[category]` also needs a concrete path in `SAMPLE_PATHS`.

What each role means here:

- `anon` is a cookie-less HTTP client. It follows redirects one hop at a time,
  so it sees the server's own status codes and `Location` headers.
- `demo` is a signed-out browser, which renders the SessionProvider guest
  shell. It is not a `signInAs` role. It makes the same requests as `anon`,
  but checks what the browser shows.
- `user`, `admin` and `super_admin` are the fixture accounts, signed in with
  `signInAs`.

What each cell checks:

- `render` / `render-readonly`: the page answers 200 with no redirect, its
  marker heading is visible, and the browser stays on the page. The
  read-only control checks belong to the section 6 suite (#16).
- `redirectâ†’/sign-in` / `redirectâ†’/`: **no flash**. The first response to the
  requested URL must already be a redirect; for `anon`, every redirect body
  must also lack the protected page's marker. The browser then shows the
  destination's marker and none of the protected page's. A client-side
  (`useEffect`) redirect fails, because the protected page answered 200 first.
- `404`: the response status is 404.
- `not-applicable`: skipped.

Removed URLs have no compatibility routes (#96). `sign-in.spec.ts` checks that
`/auth` and `/auth/callback` return 404, and `admin.spec.ts` that
`/admin/admin-review` is 404 for an admin and sends everyone else to `/` like
any `/admin` path.
`/sign-in/callback` has no section 5 row. `sign-in.spec.ts` checks that the proxy
lets both signed-out and signed-in visitors reach its route handler.

The matrix is the spec. If a page test fails, fix the code. Change a cell only
as a deliberate policy change, and update AUTHZ_MATRIX.md in the same PR.

## Controls

`controls/` checks the section 6 tables: `market-detail.spec.ts` (6a),
`global-nav.spec.ts` (6b) and `admin-pages.spec.ts` (6c). Each row's tests sit
in `describeControl(section, rowName, ...)`, where `rowName` is the row's first
cell without backticks. **Add a 6aâ€“6c row and its `describeControl()` call
together**: `coverage.spec.ts` fails when a row has no call, and a call whose
name is not a row fails on its own.
`role-preview.spec.ts` covers what the admin role-preview toggle hides and
keeps (AUTHZ_MATRIX.md section 2): admin-only controls hide, identity overlays
stay, admin pages send the previewing browser to `/`, a reload or sign-out
ends the preview, and API requests carry no preview and keep the admin's own
session. The toggle flips state, so click it only when it is in the opposite
state.

- `marketIn(state, setup)` (from `controls/market-states.ts`) builds a market in
  `open`, `closed`, `resolved`, `proposed`, `disputed`, `community` or
  `admin_review` state. Overlays come from real rows made through the API:
  `bettors`, `refunded` (bet, then an admin backroll), `disputer`,
  `disputeVoters` and `communityVoters`. Only closing, resolving and escalating
  are direct writes, since no user API does them.
- Every test first waits for text that only renders once the page knows the
  viewer and the market state (a creator note, a "You voted" note, a sign-in
  prompt). Only then does it assert `hidden`, so a half-loaded page cannot pass.
- `expectCell(cell, ...locators)`: `visible` means rendered and enabled,
  `disabled` means rendered with the `disabled` attribute, `hidden` means not
  rendered.
- Section 6d: hidden or disabled controls with a permission reason also call
  the API as that viewer and assert the rejection status.
- Clicks and typing can be lost before hydration. Tests that interact retry
  inside `expect(...).toPass()`, and never click anything that changes data.

`portfolio.spec.ts` seeds proposals by two accounts and checks that the user's
portfolio page and its APIs show only the user's own.

## Error messages

The app has no toast component. A failed action shows its message inline, in an
element with `role="alert"` (`role="status"` for the success message on
`/admin/users`), and the text is the backend's own `detail.message`, read by
`parseApiError`. Give any new inline error message `role="alert"`, or its test
has nothing to select. Each test asserts the message listed for its code in
[OBSERVABILITY.md](../../docs/OBSERVABILITY.md#user-facing-messages); no page
rewords a backend message.

Every test in `error-toasts/` makes both assertions through
`expectSafeMessage()`: the text equals the expected message exactly, and it
matches none of `RAW_ERROR_MARKERS` (SQL, tracebacks, `HTTPException`, raw
bodies, email addresses).

Failures come from the real backend. `error-toasts/helpers.ts` documents the
three ways a test makes it reject an action the page offers:

- a stale page: change the database after the page loaded, then click;
- another caller: `changeRequest(page, match, { token })` sends the request
  with a different fixture account's token;
- a changed request: `changeRequest(page, match, { path | body })`.

`mockApi()` returns a canned response and is used only where the backend
cannot be made to produce the failure on demand: `BET_INVALID_AMOUNT` (the
request model refuses non-positive amounts first, so the database function's
check is unreachable) and `RESOLUTION_WINDOW_EXPIRED` (every route settles an
expired window before it calls the database function, so the code only occurs
in a race). Each of those tests says so, and the 5xx tests in `hygiene/` are
canned because they test how the page handles a failure, whatever its cause.

Use `actAndAwaitResponse()` to click: it retries until a request goes out
(clicks before hydration are lost) and never again afterwards, then returns the
response so a test can also assert the status.

`hygiene/no-leaks.spec.ts` checks pages for a JWT. `next dev` copies request
cookies, which include the session, into the page's inline debug data, so
those tests skip themselves on a dev server and run on production builds. Run
them locally with `pnpm e2e:prod`, which builds and serves the frontend as CI
does (see [frontend/README.md](../README.md#running-e2e-tests)). Under
`pnpm e2e:prod`, or with `E2E_REQUIRE_PRODUCTION=1` as in CI, setup
rejects a dev server even if none of the six tests are selected
(`support/production.ts`).

`UNAUTHORIZED` is not a message on the page: the client refreshes the session
and retries once, then sends the user to `/sign-in` and back afterwards
(AUTHZ_MATRIX.md section 2). `error-toasts/auth-claims.spec.ts` covers both
outcomes with `changeRequest(page, match, { token, times })`, which rejects
only the first `times` matching requests when `times` is set.
