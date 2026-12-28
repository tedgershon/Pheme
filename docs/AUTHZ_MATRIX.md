# Authorization Matrix

**Status:** Intended authorization policy, API dependencies and overlays audited against repository source on 2026-11-16.
**Implementation:** Not all cells are enforced yet. See the linked issues in section 8.
Future routes are explicitly marked; HTTP codes describe the target contract.

| Task | Sections |
| --- | --- |
| Identify the caller and relevant exceptions | [Roles](#2-roles), [role overlays](#3-context-dependent-role-overlays) and [cell vocabulary](#4-cell-vocabulary) |
| Check access to a page or action | [Page matrix](#5-page-matrix) and [UI control matrix](#6-ui-control-matrix) |
| Check server permissions | [API endpoint matrix](#7-api-endpoint-matrix) and [known implementation gaps](#8-known-implementation-gaps) |
| Change a permission | [Maintenance protocol](#9-maintenance-protocol) and [required test coverage](../CONTRIBUTING.md#required-coverage) |

---

## 1. Purpose

This document is the **single source of truth** for "who is allowed to do what" across the entire Pheme application. Every gating decision — backend authorization dependency, frontend conditional render, automated test assertion — should ultimately resolve to a cell in this matrix.

### Why this exists

- **Without a written oracle, you cannot test.** Test code that asserts "non-admin gets 403" only proves the implementation is *self-consistent*, not that it matches intent. A spec gives the tests something external to compare to.
- **Without a written oracle, leaks happen by drift.** New routes inherit the gating their author remembered, not the gating that's policy. The matrix catches drift on PR review.
- **GitHub issues reference these sections.** Update related implementation and test issues when policy changes.

### Scope

- All frontend pages under `frontend/src/app/`
- Key UI controls (mutation triggers, navigation links, conditional sections)
- All FastAPI endpoints under `backend/routers/`
- Out of scope: Supabase RLS policies (defense-in-depth, tracked separately in `docs/DATA_MODEL.md`); marketing pages; static assets

---

## 2. Roles

A request authenticates a Supabase JWT, then reads the role from the matching database profile (or is anonymous). Each request resolves to exactly one role. **Context-dependent overlays** (e.g., "creator of *this* market") are listed separately in §3 and combine with a base role.

| Role ID | Detection | Notes |
|---|---|---|
| `anon` | No bearer credentials. Required authentication returns 401 and optional authentication allows public browsing. Both dependencies return 401 for a rejected token and 503 when Auth is unavailable. | Used for the public landing/markets list. Cannot mutate. |
| `demo` | Frontend-only sentinel: `user.id === "00000000-0000-0000-0000-000000000000"`. Created by `SessionProvider` when no Supabase session exists, so the UI can render the same shell for signed-out users. **No backend role exists for this.** Any actual API call from the demo client is `anon` from the backend's perspective. | Demo is a *frontend illusion*. The backend never sees a "demo user." |
| `user` | Valid JWT, `profiles.role = 'user'`. Backend: `get_current_user` returns the row. | Default role for any signed-up CMU user. |
| `admin` | Valid JWT, `profiles.role = 'admin'`. Backend: `require_admin` accepts. | Can review markets, run admin tools, backroll. |
| `super_admin` | Valid JWT, `profiles.role = 'super_admin'`. Backend: `require_super_admin` accepts; also passes `require_admin`. | Can manage user roles. |

Initial super-admin assignment is an explicit database-operator procedure,
described in [MIGRATIONS.md](MIGRATIONS.md#initial-super-admin). Migrations do
not promote a named account, and no public bootstrap API is provided.
Ordinary signup requires an Andrew email. A database operator can approve an
exact external email in `private.signup_email_exceptions`; clients and the
service role cannot write that list. Approved signups still receive only the
`user` role. Super-admin bootstrap requires a separately confirmed identity.

### Role-preview override (admin tooling)

An `admin` or `super_admin` can use the role-preview toggle in the navbar (§6b) to *render the UI as if* they were `user`. **It is presentation-only:** the backend, the proxy and the database still read the actual profile role for every decision, and the preview is never sent to the API. The tables below describe intended page, control and API authorization; the role-preview toggle does not bypass server-side checks.

- **Target.** `user` only. A super admin cannot preview as `admin`, and there is no signed-out preview; use a signed-out window for `anon`/`demo`.
- **Role, not identity.** Only the role changes. Context overlays (§3) still use the real account, so an admin previewing on a market they created or bet on still gets the creator or bettor restrictions.
- **In memory only.** The preview is client state with no storage, cookie, URL parameter or header. A full reload, sign-out or account change ends it.
- **Admin pages.** The proxy still admits the real role. While previewing, each admin page's client guard sends the browser to `/`; ending the preview restores access without a reload.

### Rejected sessions and the return path

`401` means the request has no usable identity; `403` means the identity lacks the role or context. Role and context failures never return `401`, because the client treats a `401` as a dead session ([#86](https://github.com/tedgershon/Pheme/issues/86)).

- **Signed-in client, `401` from the API.** `apiFetch` refreshes the Supabase session once and retries the request with the new token. If Auth rejects the refresh credential or the retry also gets `401`, it signs out this session only (`signOut({ scope: "local" })`, which also deletes the cookie) and loads `/sign-in?next=<current path>&reason=session_expired`. The sign-in page then says the session has ended. Concurrent `401`s share one refresh and one redirect. A temporary identity-service failure preserves the session and surfaces an unavailable state.
- **Request without a token.** A `401` goes to the caller as an ordinary error. Anonymous and demo browsing of public pages never refreshes or redirects.
- **No redirect loop.** The proxy renders `/sign-in` with a `reason` parameter even when Auth still accepts the session cookie, so a session the API rejects but Auth accepts stops on the sign-in page instead of bouncing back to the failing page.
- **Return after sign-in.** Member pages redirect anonymous visitors to `/sign-in?next=<path>` (path only, no query string). The sign-in page keeps `next` in a 10-minute `pheme-auth-next` cookie for the OAuth round trip, so no Supabase redirect allow-list entry has to match a query string. The callback redirects to it and deletes it. A signed-in visitor on `/sign-in?next=<path>` is redirected to that path. `next` must be a same-origin path other than `/sign-in`; anything else becomes `/`. Without `next`, admins land on `/admin` and everyone else on `/`.
- **Admin pages are unchanged.** Anonymous and unauthorized `/admin/*` requests still redirect to `/` without a return path (§5 policy notes).

### Public identity and private Andrew IDs

Other users see a user by username and, when one is set, display name ([#160](https://github.com/tedgershon/Pheme/issues/160)). The Andrew ID is private: its owner sees it, and admins see it only inside admin workflows their role already allows. Public pages and their APIs return the same public identity to every viewer, including a user looking at their own row on a ranking.

| Field | Who sees it | Rules |
|---|---|---|
| Username | Everyone | Required and unique; 3 to 20 ASCII letters or digits, stored in lowercase (`^[a-z0-9]{3,20}$`). The editor and the API lowercase what the user types, and the editor does not accept any other character; the database checks the stored form. A name under 3 characters is refused with `Your username must be at least 3 characters`, anything else outside the rule with the 3-to-20 rule. A new name that contains profanity or a slur is refused at save time ([DATA_MODEL.md](DATA_MODEL.md#userprofile)). The owner can change it. |
| Display Name | Everyone | Optional and not unique; up to 32 ASCII letters, digits, spaces, periods, underscores or hyphens, with whitespace collapsed and trimmed, `NULL` when unset. The editor does not accept other characters and the API refuses them. A new or changed name that contains profanity or a slur, including across spaces or punctuation, is refused at save time on the Display Name field ([DATA_MODEL.md](DATA_MODEL.md#userprofile)); an unchanged name is not rechecked. The owner can set or clear it, only through the profile API: API roles hold no `UPDATE` on `profiles`. |
| Andrew ID | Owner; admin workflows below | Taken from the sign-in email at signup and never changed: no API accepts it, the API's service credential has no `UPDATE` on it, and a trigger refuses any change. |

| Who | Andrew IDs they can retrieve |
|---|---|
| `anon`, `demo` | None. |
| `user` | Their own, from `GET /api/auth/me` (shown on Profile, Edit profile and Portfolio, not the account menu; marked Private on Profile, and a disabled field with a lock on Edit profile, so it takes no focus or cursor). |
| `admin` | Their own; creators, reviewers and dispute submitters in the review, resolution and dispute queues (§7e). |
| `super_admin` | As `admin`, plus every account's Andrew ID in the Manage User Roles directory (`GET /api/admin/users`). |

- **Presentation.** With a display name, it is the main label and the username is the second line, in the place ranking rows used for the Andrew ID. Without one, the username is the main label, shown once. Compact rankings, the podium, home highlights and the account menu use the main label; the account menu shows the username under it. The UUID stays the internal identity and row key.
- **First sign-in.** A new account gets a suggested `user<number>` username from a database counter unrelated to the email or Andrew ID, and no display name; Google's name is not used. Until the user confirms a username (`POST /api/auth/profile`), every page except `/sign-in` shows the username step in its place, so leaving and returning resumes it and saving reveals the requested page, deep links included. Accounts that existed before the `20261208000000_private_andrew_ids` migration received distinct neutral usernames and skip the step; display names that equalled the Andrew ID or email prefix were cleared.
- **Public profile fields.** `id`, `username`, `display_name`, `avatar_url`, `equipped_badges`, `tartan_coin_balance`, `role` and `created_at`.
- **Database boundary.** The `anon` and `authenticated` roles hold column-level `SELECT` on `profiles` without `andrew_id` or the setup timestamp, so a direct read, filter or embed that names `andrew_id`, and `select=*`, is refused (`42501`). No public RPC returns the column; `admin_dispute_submissions` does, after its own admin check, and `admin_list_users` (the user directory) is executable only by the service role. The five ranking functions return `username` and `display_name`. The API reads Andrew IDs with the service credential, only for the caller's own profile and after `require_admin` / `require_super_admin`. The [disposable-database suite](../supabase/tests/private_andrew_ids.sql) checks the grants, constraints and RPC results; the migration harness checks concurrent signups and username claims; and [`frontend/e2e/hygiene/andrew-ids.spec.ts`](../frontend/e2e/hygiene/andrew-ids.spec.ts) checks rendered rankings, public JSON and direct reads as a guest and as a peer, the editor's locked field and the first sign-in step.

---

## 3. Context-Dependent Role Overlays

These are not standalone roles. They combine with one of the roles in §2 to determine the cell.

| Overlay ID | Definition | Used in |
|---|---|---|
| `creator(M)` | `current_user.id == markets.creator_id` for market `M` | Resolution proposal, community-resolution start, dispute restrictions (may file only against an admin proposal; never votes) |
| `bettor(M)` | `current_user.id` appears in `bets.user_id` for market `M` | Dispute voting (excluded for fairness); filing a concern is allowed and never grants a vote |
| `submitter(D)` | `current_user.id` appears in `dispute_submissions.submitter_id` for dispute `D` | One concern per user per case |
| `community-voter(M)` | `current_user.id` appears in `community_votes.voter_id` for market `M` | Prevent double voting in community resolution |
| `dispute-voter(D)` | `current_user.id` appears in `resolution_votes.voter_id` for dispute `D` | Prevent double voting in dispute |
| `notification-owner(N)` | `notifications.user_id == current_user.id` | Mark-read, delete |
| `profile-owner(U)` | `current_user.id == U` | Profile update, daily claim |

**Notation in the tables below:** `user+creator(M)` means "a `user` who is also the creator of market `M`." Cells without an overlay apply to the bare role.

---

## 4. Cell Vocabulary

Different surfaces have different "allowed answers." Use these vocabularies, not free text.

### 4a. Pages

| Symbol | Meaning |
|---|---|
| `render` | Page fully renders for this role. |
| `render-readonly` | Page renders, but mutating UI controls are hidden/disabled per the UI-control matrix. |
| `redirect→/sign-in` | Server- or client-side redirect to sign-in. **Server-side required for protected pages** (no flash of protected content). |
| `redirect→/` | Redirect to home (e.g., admin role required, user role insufficient). |
| `404` | Page returns 404 (preferred over 403 for non-existent-from-your-perspective resources). |
| `not-applicable` | Cell does not apply (e.g., sign-in page for already-signed-in users). |

### 4b. UI Controls (buttons, links, conditional sections)

| Symbol | Meaning |
|---|---|
| `visible` | Control is rendered and clickable. |
| `disabled` | Control is rendered but visually disabled and refuses interaction. Use only when user must *see* the control to understand state (e.g., "Place Bet" disabled with tooltip "Market closed"). |
| `hidden` | Control is not rendered. Default for "you don't have permission" cases. |
| `defense-in-depth` | Both `hidden` *and* the corresponding API call would be rejected. **Required for all mutating controls** — UI hiding is a UX nicety, not a security boundary. |

### 4c. API Endpoints

| Symbol | Meaning |
|---|---|
| `200` / `201` | Success. |
| `204` | Success, no body. |
| `400` | Domain/action validation failure. |
| `422` | Request-schema validation failure (including field errors). |
| `401` | No or invalid auth credentials. |
| `403` | Authenticated but role insufficient, or context overlay forbids (e.g., `creator(M)` trying to bet on `M`). |
| `404` | Resource doesn't exist *or* exists but the role shouldn't know it does. Prefer `404` over `403` for resource-existence privacy. |
| `409` | Conflict (e.g., already voted, market closed). |
| `429` | Rate limited (`RATE_LIMITED`). Only the public contact form (§7j) limits requests today. |
| `5xx-ok` | Genuine server error allowed (e.g., DB unreachable). Not "an exception leaked." |
| `5xx-bug` | Should never occur for this role; if observed, that's a bug to fix. |

---

## 5. Page Matrix

Routes from `frontend/src/app/`, plus explicitly planned pages. This is intended policy, not a claim that every redirect is implemented.

| Path | `anon` | `demo` | `user` | `admin` | `super_admin` | Notes |
|---|---|---|---|---|---|---|
| `/` | `render-readonly` | `render-readonly` | `render` | `render` | `render` | Curated dashboard with a featured open market and capped open/pending-resolution cards; market reads are public, betting requires auth. |
| `/markets` | `render-readonly` | `render-readonly` | `render` | `render` | `render` | Full market browsing with open, pending-resolution and closed sections. The topic filter defaults to All, which includes uncategorized markets; each topic has its own path (`/markets/[category]`). |
| `/markets/[category]` | `render-readonly` | `render-readonly` | `render` | `render` | `render` | The `/markets` page filtered to one topic by its slug (`/markets/greek-life`), served by the `[id]` route. `/markets/all` redirects to `/markets`. |
| `/markets/[slug]` | `render-readonly` | `render-readonly` | `render` | `render` | `render` | Detail page at the market's slug (`/markets/will-cmu-win-homecoming`), served by the `[id]` route. Bet/resolve/dispute controls per UI matrix. A `/markets/<uuid>` link from before slugs opens the same market: public markets redirect on the server (`308`); for a private market the viewer can see, the page loads by UUID and then shows the slug path. Neither path reveals a private market, or its slug, to anyone else. Market slugs never equal `create`, `all` or a topic segment. |
| `/markets/create` | `redirect→/sign-in` | `redirect→/sign-in` | `render` | `render` | `render` | Anonymous/demo cannot create markets; the proxy redirects before rendering. |
| `/portfolio` | `redirect→/sign-in` | `redirect→/sign-in` | `render` | `render` | `render` | Shows current user's bets only. |
| `/profile` | `redirect→/sign-in` | `redirect→/sign-in` | `render` | `render` | `render` | Own identity (username, and Andrew ID marked Private), streaks, recent positions and equipped badges. |
| `/profile/edit` | `redirect→/sign-in` | `redirect→/sign-in` | `render` | `render` | `render` | Edit own display name and photo. Username and optional display name are editable; Andrew ID is read-only, locked and marked Private. |
| `/leaderboard` | `render` | `render` | `render` | `render` | `render` | Public ranking: This week, All. |
| `/leaderboard/[[...filters]]` | `render` | `render` | `render` | `render` | `render` | Filtered ranking: an optional period (`month` or `all`) and then an optional topic slug, such as `/leaderboard/month/greek-life`. `/leaderboard/week` and `/leaderboard/week/<category>` redirect to the path without `week`; other segments are 404. |
| `/privacy-policy` | `render` | `render` | `render` | `render` | `render` | Public privacy policy, linked from sign-in. |
| `/terms-of-service` | `render` | `render` | `render` | `render` | `render` | Public terms of service, linked from sign-in. |
| `/market-guidelines` | `render` | `render` | `render` | `render` | `render` | Public market approval guidelines, linked from step one of `/markets/create` and quoted by the reviewer reference on `/admin/review`. |
| `/contact` | `render` | `render` | `render` | `render` | `render` | Public contact form for support, privacy and account-deletion requests, linked from the privacy policy and terms of service. Needs no sign-in, so people who lost access to their account can use it. |
| `/resolutions` | `render-readonly` | `render-readonly` | `render` | `render` | `render` | Voting controls require auth. |
| `/rewards` | `redirect→/sign-in` | `redirect→/sign-in` | `render` | `render` | `render` | Per-user badge progress. |
| `/sign-in` | `render` | `render` | `redirect→/` | `redirect→/` | `redirect→/` | Sign-in page; redirect already-signed-in users (to a safe `next` path when given). With `reason=session_expired` it renders for everyone (§2 rejected sessions). |
| `/admin` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | Admin landing: decision and creator follow-up queues and view-only dispute monitoring, followed by statistics. |
| `/admin/review` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | "Approve New Markets": `pending_review` queue, plus the latest 50 approved markets (any later status, shown as a badge) and 50 denied. |
| `/admin/creator-follow-up` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | Closed binary markets eligible for an admin proposal, oldest first. |
| `/admin/disputes` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | "Monitor Disputes": view-only dispute cases (`disputed`, and `admin_review` with a case) and their submissions. |
| `/admin/resolve` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | "Resolve Markets": the admin resolution queue (`admin_review` status), one collapsed row per market (title and escalation reason); selecting a row opens its evidence and settlement controls, and `#resolve-<market-id>` opens that row. It also has loading, empty and error states. |
| `/admin/stats` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | `render` | "Platform Statistics": cumulative stats. |
| `/admin/users` | `redirect→/` | `redirect→/` | `redirect→/` | `redirect→/` | `render` | "Manage User Roles": super admin only. |

### Page-matrix policy notes

- All redirects should be **server-side** (Next.js middleware or server-component check) rather than client-side `useEffect`. A client-side redirect ships the protected component code to the browser and shows a flash before redirecting.
- `/admin/*` should redirect to `/`, not return 403, so a curious non-admin doesn't learn admin URLs exist.

Page gates are enforced in [`src/proxy.ts`](../frontend/src/proxy.ts) before
rendering: Supabase Auth `getUser()` validates identity, and admin routes read
`profiles.role` for that identity. `/admin/users` (including descendants) requires
`super_admin`; other admin routes accept `admin` or `super_admin`. Anonymous
member pages redirect to `/sign-in?next=<path>`; anonymous/unauthorized admin
requests redirect to `/`. Missing service configuration or an unavailable identity or required role lookup produces an unavailable state. Protected pages require a confirmed identity and role. Signed-in
`/sign-in` requests redirect to a safe `next` path or `/`, except with a `reason`
parameter (§2 rejected sessions); the OAuth callback remains accessible. Session-cookie updates are preserved
on redirects. Client-side visibility/preview controls supplement these checks;
API authorization remains independent.

[Proxy tests](../frontend/src/__tests__/proxy.test.ts) cover these redirects,
role restrictions, failure cases, cookie propagation and matcher coverage.
Browser tests in [`frontend/e2e/page-gating/`](../frontend/e2e/page-gating/)
check every cell of this table for all five roles, including that each redirect
is the server's first response ([#15](https://github.com/tedgershon/Pheme/issues/15)).
They read the table from this file, so a new row needs a `describePage()` call
there; a coverage test fails otherwise. Section 6 controls have the same kind
of browser coverage (§6d).

---

## 6. UI Control Matrix

Only mutating or context-conditional controls are listed. Read-only sections (probability charts, market info) follow page-matrix rules.

### 6a. Market detail page (`/markets/[slug]`)

`M` = the market being viewed.

| Control | `anon` / `demo` | `user` (no overlay) | `user+creator(M)` | `user+bettor(M)` | `admin` | `super_admin` |
|---|---|---|---|---|---|---|
| Place Bet (binary YES/NO) | `hidden` (sign-in CTA) | `visible` if `M.status='open'`, else `hidden` (status note explains why betting stopped) | `hidden` (creators can't bet on own markets) | `visible` if `M.status='open'`, else `hidden` (status note) | same as `user` | same as `user` |
| Place Bet (multichoice) | `hidden` | `hidden` | `hidden` | `hidden` | `hidden` | `hidden` |
| Propose Resolution (YES / NO) | `hidden` | `hidden` | `visible` if `M.status='closed'` | `hidden` | same creator restriction | same creator restriction |
| Start Community Resolution | `hidden` | `hidden` | `visible` if `M.status='closed'` | `hidden` | same creator restriction | same creator restriction |
| Submit Dispute / Concern | `hidden` (sign-in note) | `visible` if proposal and dispute window active, or `M.status='disputed'`, voting not ended and not `submitter(D)`; excludes the proposer | same as `user` when an admin proposed the outcome for them (opening the case or adding one concern, within the usual deadlines), otherwise hidden | same as `user` (active and refunded bettors may submit) | same as `user` | same as `user` |
| Cast Dispute Vote (YES / NO) | `hidden` (tally and sign-in note only) | `visible` if `M.status='disputed'`; `disabled` once `dispute-voter(D)` or voting ended | `disabled` (tally shown, with reason), also on an admin proposal they may file against | `disabled` with reason (active and refunded bettors excluded for fairness) | same as `user` | same as `user` |
| Cast Community Vote (YES / NO) | `hidden` (sign-in note) | `visible` if community window active and not `community-voter(M)` | `hidden` | `visible` | `visible` | `visible` |
| Backroll Panel | `hidden` | `hidden` | `hidden` | `hidden` | `visible` if `M.status != 'resolved'`; Execute `disabled` once the market has been backrolled, with the stored result shown | same as `admin` |
| Admin Resolve banner (when `M.status='admin_review'`) | `hidden` | `hidden` | `hidden` | `hidden` | `visible` — informational link to `/admin/resolve` (resolution happens only in the queue) | `visible` |

### 6b. Global navigation / shell

| Control | `anon` / `demo` | `user` | `admin` | `super_admin` |
|---|---|---|---|---|
| Sign In button | `visible` | `hidden` | `hidden` | `hidden` |
| Profile dropdown | `hidden` | `visible` | `visible` | `visible` |
| Notification bell | `hidden` | `visible` | `visible` | `visible` |
| "Admin Panel" menu link | `hidden` | `hidden` | `visible` (in the account dropdown) | `visible` |
| Role-preview toggle | `hidden` | `hidden` | `visible` | `visible` |
| Navigation menu | `visible` | `visible` | `visible` | `visible` |

The name card in the profile dropdown links to `/profile/edit`. The menu lists
Profile, Portfolio and Rewards, with Sign Out in the footer. Admin Panel is
available to the roles above. From their overview, members can edit their own
profile or equip and remove their own unlocked badges via `PATCH /api/auth/profile`.

The role-preview toggle (§2) is an icon-only "View as user" button in the
header, immediately left of the notification bell from the `lg` breakpoint
(1024px) up, and in the navigation menu below it. It
shows an eye when the preview is off and a crossed-out eye when it is on, and
reports its state with `aria-pressed`. Its hover and keyboard-focus label says
what a click will do: "View as user" or "Exit user preview". It renders from the real role, so it
stays visible while previewing and the admin can always end the preview. While a
preview is active, a bar directly under the navbar on every page says the UI is
shown as a regular user with permissions unchanged. Its "Close"
button (an X) hides the bar while the preview continues, and the bar returns the next time the preview
is turned on. Only the icon (or a reload or sign-out) ends the preview. The other cells in this section and in §6a and §6c
follow the previewed role.

The navigation menu is an icon-only "Menu" button at the right end of the
header below the `lg` breakpoint (1024px), the width under which the full bar
no longer fits. Its panel holds the Markets, Resolutions and Leaderboard links
and, for signed-in accounts, the visit streak, coin balance and role-preview
toggle, which leave the bar at those widths. The bell, the profile dropdown and
the Sign In button stay in the bar. From `lg` up the menu is not shown and
those controls sit in the bar.

### 6c. Admin pages

| Control | `user` | `admin` | `super_admin` |
|---|---|---|---|
| `/admin` market queue links "Review proposals", "Resolve markets", "Creator follow-up" and "Monitor disputes" | n/a | `visible` | `visible` |
| `/admin` Users panel button "Manage User Roles" | n/a | `hidden` | `visible` |
| Propose outcome (`/admin/creator-follow-up`) | n/a (page redirects) | `visible` for eligible markets | `visible` |
| Approve Market button (`/admin/review`) | n/a (page redirects) | `visible` for `pending_review` markets | `visible` |
| Deny Market button (`/admin/review`) | n/a | `visible` for `pending_review` markets | `visible` |
| Resolve as YES / NO / AMBIGUOUS buttons (`/admin/resolve`) | n/a | `visible` in the expanded row of an `admin_review` market; multichoice markets show only AMBIGUOUS; `hidden` on markets the admin created | same as `admin` |
| Search Users input (`/admin/users`) | n/a | `hidden` (page redirects) | `visible` |
| Promote/Demote User (`/admin/users`) | n/a | `hidden` | `visible` on `user` and `admin` rows; `hidden` on `super_admin` rows, including self (the API also refuses a self change) |

Admins have four queue links on the dashboard: `/admin/review`, `/admin/resolve`
`/admin/creator-follow-up` and `/admin/disputes?status=disputed` (Voting). Opening `/admin/disputes`
directly shows All. Super admins also have **Manage User Roles**. The statistics
page remains accessible at `/admin/stats` (section 5).

### 6d. Defense-in-depth requirement

Every permission-based hidden mutation must also be rejected by the API for that role/context. State-invalid actions may return 400/409 instead. UI hiding is not an authorization boundary. Matrix-driven API coverage runs in CI: each cell of section 7 is a test (`backend/tests/_matrix_cells.py`), and a route without a cell fails `test_route_coverage.py`. Those tests check the HTTP layer; SQL enforcement is covered by the disposable-database suite.

Browser tests in [`frontend/e2e/controls/`](../frontend/e2e/controls/) check
the 6a, 6b and 6c rows per role, overlay (creator, active and refunded bettor,
submitter, voter) and market state, including admins acting as creators and
bettors ([#16](https://github.com/tedgershon/Pheme/issues/16)). Hidden controls
with a permission reason are paired with the API call they would make, which
must be rejected. Each row's tests sit in a `describeControl()` call named after
the row; a coverage test fails when a row has none. `role-preview.spec.ts`
checks that previewing hides the admin-only controls, keeps the identity
overlays, and leaves every API request unchanged.

---

## 7. API Endpoint Matrix

Listed by router. Path prefix shown above each table. `M` = path-param market.

### 7a. `auth.py` — `/api/auth`

| Method | Path | `anon` | `user` (incl. `profile-owner`) | `admin` | `super_admin` |
|---|---|---|---|---|---|
| GET | `/me` | `401` | `200` (own profile) | `200` | `200` |
| POST | `/profile` | `401` | `201` (confirms own username; `409` if taken; `400` if the new username or display name contains profanity or a slur) | `201` | `201` |
| PATCH | `/profile` | `401` | `200` (updates own; `409` if the username is taken; `400` if the new username or display name contains profanity or a slur) | `200` | `200` |
| POST | `/claim-daily` | `401` | `200` / `409` if already claimed today | `200` / `409` | `200` / `409` |

`GET /me` also records the *caller's* daily visit and returns only their own login
streaks. No route accepts a user ID or date for a check-in, and no other user's
streak is exposed.

`POST /profile` finishes first sign-in: it saves the caller's username and optional display name and marks the username confirmed. Neither profile route accepts `andrew_id` (`422`).

**Response contracts ([#222](https://github.com/tedgershon/Pheme/issues/222)).** `GET /me` returns the account snapshot (`UserProfileResponse`, TypeScript `UserProfile`): the stored profile fields, `avatar_revision`, the wallet and claim fields (`tartan_coin_balance`, `claimed_today`, `claim_eligible`, `claim_amount`, `above_cap`) and the login streaks (`current_streak`, `longest_streak`; `null` when not looked up). The wallet, claim and streak fields are computed for that request and are required in the OpenAPI schema. `POST` and `PATCH /profile` return the stored profile only (`ProfileSaveResponse`, TypeScript `ProfileSaveResult`): `id`, `andrew_id` (private to the caller), `username`, `display_name`, `username_confirmed`, `created_at`, `role`, `equipped_badges` and `avatar_url`. `PATCH` also returns `avatar_revision` and `replaced_avatar_url` (`ProfileUpdateResponse`, TypeScript `ProfileUpdateResult`, [#228](https://github.com/tedgershon/Pheme/issues/228)). The displaced URL is null when the save left the photo unchanged. A replacement uploaded against an earlier revision receives `409 AVATAR_CHANGED`. The browser removes retired files using the existing owner-only Storage policy. Only the backend can update the revision. A save computes no claim and records no login visit, and its response has none of the snapshot-only fields. A save result is not assignable to `UserProfile`, so the client copies only the fields it saved into the cached account and refetches the rest. The stored profile fields, their types, the caller-only `andrew_id` and the role the caller already has are the same on both responses; no route returns `andrew_id` to anyone else, and the public rankings and directories are unchanged.

*Transition.* Before #222 the save routes also returned `tartan_coin_balance` and the claim and streak fields, but the claim and streak values were schema defaults (`claimed_today` false, `claim_eligible` true, `claim_amount` 1000, streaks `null`) and never the account's state. The only caller is this repository's web client, which already ignored them (#183), so the fields were removed in one change with no deprecation period. A caller that needs the wallet, claim or streaks calls `GET /me`.

**Note:** `PATCH /profile` updates the *caller's* profile only. There is no admin endpoint to edit other users' profile fields except `PUT /api/admin/users/{id}/role` for role changes.

### 7b. `markets.py` — `/api/markets`

| Method | Path | `anon` | `user` | `user+creator(M)` | `admin` | `super_admin` |
|---|---|---|---|---|---|---|
| GET | `` | `200` | `200` | `200` | `200` | `200` |
| GET | `/hot` | `200` | `200` | `200` | `200` | `200` |
| GET | `/trending` | `200` | `200` | `200` | `200` | `200` |
| GET | `/top` | `200` | `200` | `200` | `200` | `200` |
| GET | `/{id}` (UUID or slug) | `200` / `404` | `200` / `404` | `200` | `200` | `200` |
| POST | `` | `401` | `201` / `400` / `422` | `201` / `400` / `422` | `201` / `400` / `422` | `201` / `400` / `422` |
| POST | `/{id}/resolve` | `401` | `403` | `200` if `M.status='closed'` else `400` | `200` if creator and closed, otherwise `403` / `400` | same |
| POST | `/{id}/community-resolution` | `401` | `403` | `200` if `M.status='closed'` else `400` | `200` if creator and closed, otherwise `403` / `400` | same |
| POST | `/{id}/dispute` | `401` | `200` if eligible else `400`/`403`/`409` | `403 DISPUTE_CREATOR_RESTRICTED` on their own proposal or community delegation; `200` on a different admin's proposal (opens the case, or adds their one concern to its open case); `409` for a duplicate; `400` once the market is in `admin_review` or `resolved` | `200` if eligible else `400`/`403`/`409`; `403 PROPOSER_RESTRICTED` on their own admin proposal | same as `admin` |
| GET | `/{id}/dispute` | `200` / `404` | `200` / `404` | `200` / `404` | `200` / `404` | `200` / `404` |
| GET | `/{id}/dispute/submissions` | `200` | `200` | `200` | `200` | `200` |
| GET | `/{id}/dispute/eligibility` | `401` | `200` | `200` | `200` | `200` |
| POST | `/{id}/dispute/vote` | `401` | `403` if `bettor(M)`; `409` if `dispute-voter(D)`; `404` if no dispute; else `200` | `403 DISPUTE_CREATOR_RESTRICTED` (never eligible to vote, including on an admin proposal they may file against) | same as `user` | same as `user` |
| GET | `/{id}/dispute/votes` | `200` / `404` if no dispute | `200` / `404` | `200` / `404` | `200` / `404` | `200` / `404` |
| GET | `/{id}/dispute/votes/tally` | `200` (`vote` is null) / `404` if no dispute | `200` (with own vote) / `404` | `200` / `404` | `200` / `404` | `200` / `404` |

**Market visibility:** the default list excludes `pending_review` and `denied`
for every role. Explicit filters for either status return an empty list to
anonymous callers, only the creator's records to ordinary users,
and all matching records to admins and super-admins. Category and pagination
apply after the ownership restriction. Detail requests for those private states
return the same `404 MARKET_NOT_FOUND` as a missing ID unless the caller is the
creator or an admin. Approved market states remain publicly readable.
`GET /{id}` accepts the market's UUID or its slug (#138) and applies the same
rules to both; a canonical UUID is always looked up as an ID.

These rules also apply to direct Supabase reads through SELECT RLS. Option
labels inherit their parent market's visibility. The backend passes validated
user JWTs to these reads and keeps explicit API ownership checks even when its
configured key can bypass RLS. The browser resets cached queries on sign-out
or account changes, including private market details and admin review results.

### 7c. `bets.py` — `/api/markets`

| Method | Path | `anon` | `user` | `user+creator(M)` | `admin` | `super_admin` |
|---|---|---|---|---|---|---|
| POST | `/{id}/bets` | `401` | `201` for an open binary market with sufficient balance, `400` for multichoice, `409` for a closed market or insufficient balance | `403` on own binary market, `400` for multichoice | same as `user` | same as `user` |
| POST | `/{id}/bets/option` | `401` | `400` | `400` | `400` | `400` |
| GET | `/{id}/bets` | `200` | `200` | `200` | `200` | `200` |

### 7d. `resolution.py` — `/api/markets`

| Method | Path | `anon` | `user` | `user+creator(M)` | `user+community-voter(M)` | `admin` | `super_admin` |
|---|---|---|---|---|---|---|---|
| GET | `/resolutions` | `200` | `200` | `200` | `200` | `200` | `200` |
| POST | `/{id}/community-vote` | `401` | `200` if window active | `403` (creator cannot vote on own) | `409` (already voted) | `200` if window active | `200` if window active |
| GET | `/{id}/community-votes` | `200` | `200` | `200` | `200` | `200` | `200` |
| GET | `/{id}/community-votes/tally` | `200` (`vote` is null) | `200` (with own vote) | `200` | `200` (with own vote) | `200` (with own vote) | `200` (with own vote) |

### 7e. `admin.py` — `/api/admin`

| Method | Path | `anon` / `user` | `admin` | `super_admin` |
|---|---|---|---|---|
| POST | `/markets/resolution-reminders/run` | `401` / `403` | `200` | `200` |
| GET | `/stats` | `401` / `403` | `200` | `200` |
| GET | `/dashboard/activity` | `401` / `403` | `200`; `422` for a period other than `weekly`, `monthly` or `all_time` | same |
| GET | `/creator-follow-up?offset=&limit=` | `401` / `403` | `200` | `200` |
| POST | `/markets/{id}/propose` | `401` / `403` | `200` on an eligible binary market with YES/NO and evidence, `409` if ineligible | same |
| GET | `/dashboard/queues` | `401` / `403` | `200` | `200` |
| GET | `/users?q=&after=&limit=` | `401` / `403` | `403` | `200` with or without `q`; `422` for a `limit` outside 1 to 500 |
| PUT | `/users/{id}/role` | `401` / `403` | `403` | `200`; `400` for self or an invalid role; `404 NOT_FOUND` if the target profile is absent at lookup or update |
| POST | `/markets/{id}/backroll` | `401` / `403` | `200` if `M.status != 'resolved'` else `400`; `409` once the market has been backrolled | same |
| GET | `/markets/review` | `401` / `403` | `200` | `200` |
| POST | `/markets/{id}/review` | `401` / `403` | `200` if `M.status='pending_review'` else `400`; `409` once `close_at` has passed | same |
| GET | `/markets/admin-review` | `401` / `403` | `200` | `200` |
| GET | `/markets/disputes` | `401` / `403` | `200` | `200` |
| POST | `/markets/{id}/resolve` | `401` / `403` | `200` if `M.status='admin_review'`; `400` for other states or YES/NO on multichoice; `403` for the market creator or proposing admin | same |

**Admin dashboard (#164):** both dashboard routes return counts only, never
market or user rows. They call `admin_dashboard_activity` and
`admin_market_queues` with the caller's JWT; the functions refuse anyone who is
not an admin, a super admin or the service credential. `GET /dashboard/queues`
first applies expired transitions, like the queue listings below.

**User directory (#161):** `GET /users` lists every account, users, admins
and super admins alike, ordered by Andrew ID from A to Z ignoring case, then by
the stored spelling. `q` keeps Andrew IDs that contain it, ignoring case. Each
response holds up to `limit` accounts (default 200, at most 500) and a
`next_cursor`, the last Andrew ID listed, to pass as `after`; it is `null` on the
last page. Manage User Roles reads every page when it opens or filters, so the
whole directory is listed without a "load more" step. The route calls
`admin_list_users` with the service credential after `require_super_admin`;
admins and API roles cannot list accounts.

**Admin resolution queue:** `GET /markets/admin-review` first applies expired
dispute/community transitions, then lists `admin_review` markets oldest close
first. Each item carries the market (all criteria, source and link, creator
proposal and deadlines), the creator's Andrew ID, every dispute submission
with its submitter, YES/NO tallies for dispute and community votes, and the number of
distinct bettors. It does not list individual voters.

**Dispute submissions (#49).** `POST /{id}/dispute` files one concern. The first
one (market `pending_resolution` with a proposal and an open dispute window)
opens the market's single dispute case: the market becomes `disputed` and the
48-hour voting deadline starts. While the market is `disputed` and that
deadline has not passed, any other participant except the proposer can add one concern; it never
moves a deadline or creates a second case. Responses: `403
DISPUTE_CREATOR_RESTRICTED` (the market's creator, on their own proposal or community delegation;
checked before the market's state), `403 PROPOSER_RESTRICTED` (the admin who made the
proposal), `409 DISPUTE_ALREADY_FILED` (the caller
already submitted; submissions cannot be amended), `409
RESOLUTION_WINDOW_EXPIRED` (window closed), `400
MARKET_NOT_PENDING_RESOLUTION` (any other state, including `admin_review`),
`422 VALIDATION_FAILED` (explanation not 1 to 1,000 characters after
trimming), `403 FORBIDDEN` (JWT subject differs from the submitter).

*Visibility.* Explanations are public so neutral voters can weigh them:
`GET /{id}/dispute/submissions` returns `total`, the caller's `has_submitted`
and a page (`limit` 1-100, default 50) of `{id, explanation, created_at,
is_mine}` rows, oldest first. Submitters are anonymous to everyone but admins.
`disputes` is publicly readable (it exposes the first filer's id) but not
writable by API roles. `dispute_submissions` has no table
grants for `anon`/`authenticated` and is reachable only through `list_dispute_submissions` (public, anonymised) and
`admin_dispute_submissions` (admins only).

*Creator eligibility.* Whether the market's creator may file depends on who made the
challengeable proposal ([MARKET_LIFECYCLE.md](MARKET_LIFECYCLE.md#who-may-file-a-concern)).
They may file only against an admin proposal made through creator follow-up, within its
dispute window, or add their one concern to that proposal's open case until its voting
deadline. A creator who proposed the outcome, or delegated to community resolution,
gets `403 DISPUTE_CREATOR_RESTRICTED` even when another participant already opened a case.
Once the market is in `admin_review` (the final adjudication is pending) or `resolved`,
nobody can file; the creator of an admin proposal gets `400
MARKET_NOT_PENDING_RESOLUTION`. Filing is separate from voting: the creator never votes
(`403 DISPUTE_CREATOR_RESTRICTED` on `/dispute/vote`), and neither does the proposing
admin. The proposing admin also cannot file or make the final adjudication.

*Caller eligibility.* `GET /{id}/dispute/eligibility` (signed in) returns the
caller's own `is_creator`, `is_bettor` (active or refunded, the same rule as
`cast_dispute_vote`, which checks current bets and `bet_placement` ledger
entries, so a refund does not restore a vote), `vote` and `can_vote`, so the
page can disable the vote buttons with a reason instead of letting the server
refuse a click. It reports nothing about other users and ignores the deadline;
`cast_dispute_vote` stays the gate.

*Admin queue.* `GET /markets/disputes?status=disputed|admin_review&limit=1-50&offset=`
lists cases grouped by market, oldest case first, for markets still in voting
(`disputed`) and awaiting a decision (`admin_review`); `resolved` markets are
excluded. Each item has the market (criteria, source, proposal, deadlines),
creator, case deadlines, YES/NO tallies, bettor count, `submission_count` and
every submission with its submitter's Andrew ID and `bettor_context` (`none`,
`active` or `refunded`). It is read-only; settlement stays on
`POST /markets/{id}/resolve`, which only accepts `admin_review` markets. The
same submissions are embedded in each `GET /markets/admin-review` item.

**`POST /markets/{id}/resolve`:** accepts `YES`, `NO` or `AMBIGUOUS` (other
values are `422`). One SQL transaction checks the admin role, locks the market,
requires `admin_review`, rejects the market's creator and the proposing admin, and settles: YES/NO pay
binary winners through the existing settlement; AMBIGUOUS refunds every stake
(binary or option). The response adds `refunded_total` and `refunded_users` for
AMBIGUOUS. Repeats or concurrent submissions after settlement return
`400 MARKET_ALREADY_RESOLVED` and credit nothing. Other codes:
`400 MARKET_NOT_ADMIN_REVIEW`, `400 MARKET_NOT_BINARY`,
`403 ADMIN_RESOLUTION_CREATOR_RESTRICTED`, `404 MARKET_NOT_FOUND`.

The API forwards the admin's JWT; the RPC rejects a JWT whose subject differs
from `p_admin_id`, and anonymous database clients cannot execute it. Direct
`finalize_resolution` calls cannot settle `admin_review` markets.

### 7f. `notifications.py` — `/api/notifications`

| Method | Path | `anon` | `user` (`notification-owner` only) | `user` (not owner) | `admin` | `super_admin` |
|---|---|---|---|---|---|---|
| GET | `` | `401` | `200` (own only) | n/a (server-filtered) | `200` (own only) | `200` (own only) |
| GET | `/unread-count` | `401` | `200` | n/a | `200` | `200` |
| POST | `/read` | `401` | `200` (marks own) | n/a | `200` | `200` |
| POST | `/{id}/read` | `401` | `200` | `404` | `200` if owner else `404` | same |
| DELETE | `/{id}` | `401` | `200` | `404` | `200` if owner else `404` | same |

Each listed notification carries `market_slug` for the market in its metadata,
looked up with the caller's session, so it is `null` when the caller cannot
read that market.

A `market_submitted` review request is listed and counted only while its market
is `pending_review` and the recipient has the `admin` or `super_admin` role.
This role requirement also applies to the market's creator. Once the request is hidden,
mark-read and delete on it return 404 like any other unreadable notification.

Owner mark-read and delete preserve the existing `200 {"status":"ok"}`
contract. A repeated mark-read succeeds while the row exists; deleting it again
returns 404.

**Policy note:** for resources keyed to a single owner, prefer `404` over `403` so non-owners cannot probe for the existence of someone else's notification IDs.

### 7g. `portfolio.py` — `/api`

| Method | Path | `anon` | `user` | `admin` | `super_admin` |
|---|---|---|---|---|---|
| GET | `/portfolio/proposed-markets` | `401` | `200` (own only) | `200` (own) | `200` (own) |
| GET | `/portfolio/win-streak` | `401` | `200` (own only) | `200` (own) | `200` (own) |
| GET | `/portfolio` | `401` | `200` (own positions) | `200` (own) | `200` (own) |
| GET | `/transactions` | `401` | `200` (own) | `200` (own) | `200` (own) |

Filters on `/transactions` (`category`, `start_date`, `end_date`) only narrow the
caller's own rows. Market details on either endpoint are read with the caller's
session and are `null` for a market the caller cannot read.

There is currently no admin endpoint to view another user's portfolio or transactions. If one is added, it should require `require_admin` and live under `/api/admin/users/{id}/portfolio`.

### 7h. `rewards.py` — `/api`

| Method | Path | `anon` | `user` | `admin` | `super_admin` |
|---|---|---|---|---|---|
| GET | `/rewards` | `401` | `200` | `200` | `200` |
| GET | `/rewards/badges` | `200` | `200` | `200` | `200` |
| GET | `/rewards/badges/{user_id}` | `200` | `200` | `200` | `200` |
| POST | `/rewards/check` | `401` | `200` | `200` | `200` |

`/rewards/badges` returns the public tier catalog. The leaderboard looks up its display badges in this catalog. `/rewards/badges/{user_id}` returns public earned badges. User progress is available only through the signed-in user's Rewards page.

### 7i. `leaderboard.py` — `/api`

| Method | Path | `anon` | `user` | `admin` | `super_admin` |
|---|---|---|---|---|---|
| GET | `/leaderboard` | `200` | `200` | `200` | `200` |
| GET | `/leaderboard/weekly` | `200` | `200` | `200` | `200` |
| GET | `/leaderboard/points` | `200` | `200` | `200` | `200` |
| GET | `/leaderboard/climbers` | `200` | `200` | `200` | `200` |
| GET | `/leaderboard/win-streaks` | `200` | `200` | `200` | `200` |

`/leaderboard/points`, `/leaderboard/climbers` and `/leaderboard/win-streaks` are
public rankings. They return public profile fields, net points, ranks or streak
lengths, and `display_badges` in Rewards track order. Each of the five routes
returns `username` and `display_name` and never `andrew_id`, for any caller
(§2, public identity). A user's selection takes
precedence over the default of their highest earned tier per track.

### 7j. `contact.py` — `/api`

| Method | Path | `anon` | `user` | `admin` | `super_admin` |
|---|---|---|---|---|---|
| POST | `/contact` | `200` | `200` | `200` | `200` |

The contact form route reads no credentials: every caller is treated the same,
and a bearer token is ignored. It returns `{"status": "received"}` once the
mail server accepts the notification, `422 VALIDATION_FAILED` for a malformed
reply address, request type or message (the message may be empty only for an
account-deletion request), `429 RATE_LIMITED` after 5 accepted
requests from one client (or 30 overall) per hour on a server instance by
default, and
`503 CONTACT_DELIVERY_FAILED` when delivery is unconfigured or fails. A request
whose hidden `website` field is filled is answered as received and not sent.
The recipient comes from private server configuration and appears in no
response, error or Sentry event ([OBSERVABILITY.md](OBSERVABILITY.md#contact-form-delivery)).

---

## 8. Known implementation gaps

Request-schema failures return `422 VALIDATION_FAILED`, and `/docs`, `/redoc`
and `/openapi.json` are `404` in production (`test_docs_lockdown.py`).

Behaviors the cells assert:

- A duplicate dispute vote is `409 DISPUTE_VOTE_DUPLICATE`, consistent with the
  `409` for a duplicate community vote. Dispute voting and vote listing for a market with no
  dispute return `404 DISPUTE_NOT_FOUND`.
- State is checked before the creator when proposing resolution: a non-creator
  on a market that is not `closed` gets `400 MARKET_NOT_CLOSED`, and
  `403 RESOLUTION_NOT_CREATOR` once it is `closed`. Starting community
  resolution checks the creator first.
- Community-resolution start is idempotent (`200`) when already in community
  resolution. An expired dispute or community-vote window is `409`.
- Denying a market without notes is a domain `400 VALIDATION_FAILED`, not a
  schema `422`.
- Dispute-window and community-window expiry are not matrix cells: the API
  escalates expired markets before reaching the stored function, so those
  responses are covered by the error-mapping tests.

Public community-vote and badge reads use optional authentication for
attribution. Badges expose earned badge records and definitions, not progress
statistics; progress and badge-check operations use the authenticated user's ID.

Admins retain normal user permissions with creator/bettor/voter restrictions,
plus explicit administrative capabilities. Role-preview controls never change
the server role. The creator overlay applies to admins who created a market;
admin status alone does not authorize creator actions on someone else's market.

An admin who created a market cannot resolve it in the queue; another admin
must. Option-based (non-refund) settlement of escalated multichoice markets is
tracked in [#32](https://github.com/tedgershon/Pheme/issues/32).

The current schema exposes some profile fields publicly; do not infer that
all user identifiers are private from the owner-scoped portfolio policy.
Likewise, UI redirect destinations do not conceal the existence of route URLs.

## 9. Maintenance protocol

Change the page, control or endpoint row together with the behavior, keep
unimplemented routes marked as planned, and track discrepancies and policy
questions in GitHub Issues, linked here. When a test fails, fix the code; change
a cell only as a deliberate policy change. For each section you touch:

- **Section 5:** add or update the row's `describePage()` call in
  [`page-gating/`](../frontend/e2e/page-gating/). The page suite
  [reads this table](../frontend/e2e/page-gating/matrix.ts) and takes each
  expected cell from it, and its
  [coverage test](../frontend/e2e/page-gating/coverage.spec.ts) fails when rows
  and calls differ.
- **Sections 6a–6c:** add or update the `describeControl()` call with the row's
  name in [`controls/`](../frontend/e2e/controls/). The
  [coverage test](../frontend/e2e/controls/coverage.spec.ts) checks only that
  rows and test declarations match
  ([helpers](../frontend/e2e/controls/matrix.ts)); the expected cells are
  written in the tests.
- **Section 7:** add or update the hand-written cells in
  [`_matrix_cells.py`](../backend/tests/_matrix_cells.py), which the
  [HTTP suite](../backend/tests/test_endpoint_matrix.py) runs against an
  in-memory database, so it does not verify SQL. The
  [route coverage test](../backend/tests/test_route_coverage.py) compares
  mounted `/api` method and path pairs with those cells and requires at least
  two roles for each.
  The [route inventory](../backend/tests/test_authorization_inventory.py)
  checks each route's auth dependency.
- **No Python test reads this file.** Compare each role, overlay and outcome in
  a section 7 row with its cells by hand.
- **Optional:** [Schemathesis](../backend/README.md#run-schemathesis-locally)
  checks OpenAPI responses and anonymous access.

## 10. Related contracts

- [Product lifecycle, settlement and voter rewards](PROJECT_SPECS.md)
- [Market statuses and admin queues](MARKET_LIFECYCLE.md)
- [Wallet, service-role and RLS boundaries](DATA_MODEL.md#access-and-transaction-boundaries)
- [Error handling and diagnostics](OBSERVABILITY.md)
- [Home/browse layout work](https://github.com/tedgershon/Pheme/issues/19)
- [Input-validation work](https://github.com/tedgershon/Pheme/issues/20)
