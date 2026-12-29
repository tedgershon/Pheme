# Pheme product and architecture

Pheme lets the CMU community propose and trade on campus prediction markets
using free virtual Tartan Coins. The currency has no purchase, sale or
cash-out path. Pool shares indicate participation, not guaranteed forecasts.

## Architecture

- Next.js serves pages and uses Supabase sessions. TanStack Query manages API
  data, optimistic mutations and cache invalidation. `SessionProvider` holds
  session state; the guest sentinel is frontend-only and grants no API access.
- FastAPI validates requests and resolves authenticated users to profile roles.
  Routers coordinate PostgreSQL RPCs and lifecycle transitions.
- Supabase provides PostgreSQL, Auth and avatar Storage. SQL functions implement
  wallet changes, bets and payouts; RLS adds database access controls.
- Sentry and request-context logging support error diagnosis. See
  [OBSERVABILITY.md](OBSERVABILITY.md).

The repository includes a Vercel backend configuration. It contains no Redis
or WebSocket implementation. Resolutions and unread counts poll every 30
seconds; other query refreshes use cache staleness, focus and mutation
invalidation. Persistent hosting and push updates are proposed in
[#30](https://github.com/tedgershon/Pheme/issues/30).

## Identity, roles and wallets

Supabase authenticates accounts; the auth trigger restricts new accounts to
`@andrew.cmu.edu`, with exact-email exceptions explicitly approved by a database
operator. Exceptions permit signup only, never automatic role promotion.
Profiles have `user`, `admin` or `super_admin` roles. Admins
review markets and adjudicate escalations; super admins additionally manage
roles. Role-preview controls affect presentation only: an admin can choose
"View as user" (the eye icon beside the notification bell) to see the UI as a regular
user until they select the icon again, reload or sign out, while the server keeps using their
real role. See
[AUTHZ_MATRIX.md](AUTHZ_MATRIX.md) for the intended permissions and known gaps.

The initial grant is 1,000 Tartan Coins. A user can claim once per
`America/New_York` calendar day when spendable balance is below 5,000. The
amount is `min(1000, 5000 - tartan_coin_balance)`; active stakes do not count toward
that cap. The database records each bet, claim, refund or payout in the ledger
in the same transaction that updates the wallet. A unique daily-claim index
prevents duplicate credits for the same user and Eastern date.

Only `GET /api/auth/me` reports claim eligibility. The profile save endpoints
return the stored profile without any claim, wallet or streak field
([AUTHZ_MATRIX.md](AUTHZ_MATRIX.md#7a-authpy--apiauth)), so the client cannot
take a save as the account's state. The claim popup opens by itself only
while a claim is available. When none is, every claim action is disabled: at or above the cap
the popup and Portfolio name the spending that makes room for a full claim
(balance minus 4,000), and after today's claim they offer none until the next
Eastern day.

## Market creation and betting

### Proposal review

New proposals enter `pending_review`. Admins may edit criteria and approve
them to `open`, or deny them with feedback. Unreviewed proposals whose close
time passes are denied by lifecycle normalization. Creators cannot edit
submitted markets.

Admins review proposals against the public market approval guidelines at
`/market-guidelines`: what an approvable market includes, a profanity rule and
ten categories that are not approved. Step one of `/markets/create` links to
the page above the first input, and the create form's local draft survives
reading it. On `/admin/review`, a reviewer can add a rule's published wording
to the creator note. Following a review notification opens the linked
pending proposal even when the reviewer already has another proposal open.
`frontend/src/features/market-proposals/market-guidelines.ts` is the one
definition of the category keys, labels and descriptions; market reports (#168)
reuse those keys and labels as report reasons.

### Betting eligibility

The first release accepts only binary market proposals and YES/NO bets. Existing
multichoice records remain readable under the usual visibility rules.
The betting engine checks that the market is binary before updating any balance or pool.
The transactional engine accepts positive bets from non-creators with
sufficient balance while a market is open and before its closing time.
It updates the wallet and pool in the same transaction.

### Proposal limits

The market-text limits live in `backend/schemas/market.py` and are mirrored
in `frontend/src/features/market-proposals/constants.ts`: title 120,
description and resolution criteria 800, official source 200, individual
criteria 400 and link 500 characters.
`backend/tests/test_market_limit_parity.py` fails when the frontend
copies differ from the API.

On creation and when an admin edits the date during review, `close_at` must
fall between one hour and two calendar years after the request. The upper
bound uses the same UTC month, day and time two years later, with February 28
for a February 29 request. Reviews that leave the date unchanged keep the
proposal's date. The form clamps its picker to this window in the selected
timezone, shows backend `VALIDATION_FAILED` messages under the matching inputs
and clears only the edited field's message.

## Resolution and settlement

The lifecycle coordinator is `backend/services/market_state_machine.py`.
Reads and actions normalize expired state; these transitions are not proof
that a continuously running scheduler is deployed. Each transition is a SQL
function that re-checks its precondition under a market lock. If one fails,
the request fails with a safe error rather than returning the stale state; a
transition that a concurrent request already applied is accepted.

### Closing a market

An open market closes when its deadline passes. Request-time normalization
calls `close_expired_market`, which refuses a market that is not open or
not yet due. The only other close path is admin backroll. `place_bet` checks
`close_at` itself, so betting stops at the deadline even before the status
changes. SQL sets a resolution window on close. The creator must explicitly
start community resolution.

### Creator proposals and admin follow-up

A creator can propose YES/NO, entering `pending_resolution` with a 24-hour
dispute window. An uncontested proposal is finalized after expiry.

After 72 hours from betting close, an admin can propose YES/NO with evidence
on a still-unclaimed binary market. The creator receives an immediate
notification and may dispute it. The proposing admin cannot contest, vote
on or adjudicate that proposal.

### Dispute filing and voting

| Action | Who can participate |
| --- | --- |
| File a concern | Authenticated users other than the proposer, including active and refunded bettors. The creator may file only against an admin's follow-up proposal. |
| Vote YES/NO on a dispute | Neutral voters only. Creators, proposers and bettors (including refunded bettors) cannot vote. Voting requires no stake. |

The filing RPC binds the submitter to the caller's JWT, excludes proposers
and requires a non-null proposal and an active dispute deadline. The first
submission opens one case per market. Until its voting deadline, each other
eligible participant may add one concern. Submissions cannot be amended,
extend the deadline or open a second case ([#49](https://github.com/tedgershon/Pheme/issues/49)).

Explanations are public so neutral voters can read them. Only admins can see
submitters. Monitor Disputes (`/admin/disputes`) lists each case and its
submissions for read-only review. After the 48-hour voting deadline, at
least three votes and a non-tied majority settle the market. Otherwise it
enters `admin_review`.

### Community resolution

The creator can instead start community resolution from `closed`. This sets
a fresh 24-hour window and `pending_resolution` without a proposed outcome.
Market cards show `Community Resolution` for this track and `Proposed Yes`
or `Proposed No` for proposals. Bettors may vote here. Creators cannot.
At least three votes and a non-tied majority settle the market. Otherwise
it enters `admin_review`.

### Admin adjudication

Resolve Markets (`/admin/resolve`) lists escalated markets with their
criteria, proposal, dispute explanation, vote tallies and deadlines.
Only an admin who neither created the market nor proposed the outcome can
settle an `admin_review` market. The admin chooses YES or NO for a binary
payout or AMBIGUOUS to refund every stake with `refund` ledger entries.
The only settlement path here, `admin_resolve_market`, locks the market
and settles in one transaction. Repeats are rejected without new credits.
Multichoice markets can only be refunded here until option-based governance
and settlement are available ([#32](https://github.com/tedgershon/Pheme/issues/32)).

### Payouts and retries

Binary winning stakes receive a proportional share of the full pool, truncated
to two decimal places. If the winning pool is empty, SQL refunds all stakes.
Community winners also receive a reward based on 4% of
the pool, rounded per winning voter to two decimals. SQL validates window
expiry, quorum and majority before paying bettors and winning voters in one
transaction. Any reward failure rolls back the entire settlement. An automatic
retry for the same recorded outcome acknowledges the commit without new
credits. Conflicting outcomes and duplicate admin decisions are rejected.
Settlement must not be bypassed by direct edits to outcomes or balances.

### Admin backroll

Admin backroll cancels bets after a cutoff and refunds affected users
through an RPC. Refunds adjust the matching binary or option pool. The
bet-placement ledger preserves participation, so refunded bettors remain
excluded from dispute voting but can still file disputes.

Backroll cannot run on a resolved market. The first successful backroll
records its cutoff and result on the market. The RPC refuses later calls
under the same row lock. SQL also guards resolved content against edits.

## Rewards

Each track has five tiers. By default, the points board, Top Climbers and Hot
Streaks show a ranked user's highest earned badge per track. Equipping badges on
Rewards shows just those selections, including lower tiers. Clearing the last
selection restores the default. The track name heads its Rewards card at every
tier. The tier names below are the CMU campus names.

Rewards shows three track cards per row on desktop, two on tablet and one on
mobile. The card header shows progress toward the next badge or confirms that
all tiers are complete. Each tier shows its status, artwork, name and
description. Earned tiers can be selected or cleared from their rows.

| Track | Progress measure | Thresholds, tier 1 to 5 |
| --- | --- | --- |
| Steel Baron | Tartan Coin balance | 5,000, 7,500, 10,000, 20,000, 50,000 |
| Oracle | Correct predictions | 3, 5, 10, 20, 50 |
| Architect | Approved markets created | 1, 2, 5, 10, 25 |
| Degen | Number of bets placed | 5, 10, 20, 50, 100 |
| Whale | Largest single stake in Tartan Coins | 1,000, 2,000, 5,000, 10,000, 25,000 |

| Track | Tier 1 | Tier 2 | Tier 3 | Tier 4 | Tier 5 |
| --- | --- | --- | --- | --- | --- |
| Steel Baron | Mill Apprentice | Steelworker | Mill Foreman | Mill Owner | Andrew Carnegie |
| Oracle | Lucky Guess | Sharp Eye | Fortune Teller | Clairvoyant | Kenneth C. Griffin |
| Architect | Market Maker | Fence Painter | Booth Builder | Trend Setter | Market Maven |
| Degen | Casual Better | Regular | Enthusiast | Addicted | Degen |
| Whale | Small Fish | Koi | Dolphin | Orca | Donner Whale |

Tier names are stored on the badge definitions, so earned and equipped badges
show the current name. Each tier also has its own artwork, chosen by track and
tier in `frontend/src/features/rewards/badge-art.tsx` and drawn inside a frame
that grows more ornate with the tier. Market Maker and Kenneth C. Griffin use
the supplied images in `frontend/public/assets/`.

## Supporting surfaces

### Profile and account management

The account overview at `/profile` shows identity, streaks, balance, open-position
count and the three most recently bet-on markets. Each market with an
outstanding stake counts as one open position until it settles. A badge slot
for each Rewards track shows the explicitly equipped tier. Members can change
equipment there or on Rewards. The account menu name card and the overview both link to
`/profile/edit` to save a display name or photo change.

### Portfolio and transaction history

Portfolio and the profile preview group stakes into one position per market
with totals by side or option. Transaction History still lists each bet.

The Portfolio page shows the signed-in user's positions, transactions and
proposed markets. Each endpoint scopes its query to the caller.

#### Positions

Filter positions on Portfolio by category and by market status (All, Open or
Closed), and sort by the same orders and icons as Markets or by most recent
bet (the default). A position is Open until its market resolves, including
while the market is closed to bets or disputed; a final refund also closes it.
Size and percentages describe the whole market. Filters leave the balance and
position totals account-wide. The choice is kept in the URL (`topic`,
`status`, `sort`). Profile shows the three most recent positions without filters.

#### Transaction history filters

Transaction History filters by type and by an optional first and last day.
Claims are daily claims; Markets are bets, payouts and refunds; Resolutions are
voter rewards. The starting grant appears only under All. Both days are included
and follow Eastern time. `GET /api/transactions` applies `category`,
`start_date` and `end_date` to the caller's whole ledger before `limit` and
`offset`. This filter is separate from the positions filter and is not kept in
the URL.

Each section has a filter icon after its title. Changes apply immediately
and leave the pop-up open. Clear restores the defaults. A date range applies
once both dates are complete and in order.

#### Portfolio pagination

Positions and Transaction History on Portfolio each show their first 5
entries, with Show more when there are more. Expanded, Positions shows 10
markets a page and Transaction History 15 entries a page, each with its own
numbered page buttons. Show less returns to the preview, and expanding again
starts on page one. Positions are filtered and ordered in full before they
are paged; a change to one section's filters sends only that section back to
page one. Transaction History pages through `GET /api/transactions` (newest
first, then by ID for the same instant), requesting the filtered total with
`include_total=true` to show all page numbers, so every ledger entry is reachable.
A page that fails to load says so and offers Try again.

### Leaderboard and rankings

The Leaderboard opens on **This week** and **All**. Its main ranking
uses `GET /api/leaderboard/points`. The API also exposes net-worth gain
(`GET /api/leaderboard`) and payout-based rankings (`GET /api/leaderboard/weekly`).
The page requests the top 100 for the chosen period and topic and shows 15
a page: the podium and ranks 4 to 15 first, then 15 list rows per page.
Numbered buttons select a page directly, with the visible range on their
right. Paging reuses the fetched results. Changing the period or topic
returns to the first page. The signed-in user's row is highlighted
on its own page and pinned above or below the rows on the others.

#### Points

Points measure net profit from bets using the `bet_placement`, `payout` and `refund`
entries on resolved markets, dated by when each market resolved. Voting
rewards, daily claims and the starting grant do not count, so refunded and
backrolled stakes net to zero. Periods are the current day, week (from Monday)
or month in Eastern time, or all time. Everyone holding a bet on a matching
resolved market qualifies for the ranking, including users with zero or
negative totals. Equal points share a rank. The API returns the top 25 entries
by default. A topic category counts each market that carries it in full, so category
totals can exceed overall points. `All` markets count only in the unfiltered
ranking.

#### Top climbers

The **Top climbers** panel (`GET /api/leaderboard/climbers`) compares
each user's rank on the cumulative points ranking when the current day, week or
month began with their rank now, optionally within one topic category. Only
users who gained places are listed, largest gain first; users with no rank at
the start are left out, and there is no all-time view. New participants can
shift others' ranks. Both rankings are recalculated from the ledger, with no
stored snapshots.

### Login and win streaks

Win streaks count consecutive resolved markets on which a user came out ahead,
using the same per-market net as points. A positive net is a win, a negative
net a loss, and a zero net (such as a refund) neither extends nor ends the
streak; voting rewards do not count and there is no minimum stake. Markets
count in resolution order, with the market ID breaking ties. Users read their
own current and longest streak (`GET /api/portfolio/win-streak`), and a public
ranking (`GET /api/leaderboard/win-streaks`) lists running streaks by current
length, with equal lengths sharing a rank. The **Hot streaks** panel on
`/leaderboard` shows the top four entries and the signed-in user's own streak.

Login streaks count consecutive Eastern-time days on which a signed-in user
visits. Loading the account via `GET /api/auth/me` records the day and returns
the current and longest streak. The navbar shows the current streak. The
daily claim popup shows the current and best streak when available. A missed
day restarts the count at 1.
Streaks are private to the user and award no coins. If a check-in fails, the
profile still loads and the streaks are reported as unknown.

### Market filtering and sorting

#### Shareable paths

Markets and Leaderboard filters have shareable paths. `/markets` shows All,
including uncategorized markets, and `/markets/<category>` shows one topic.
The Leaderboard path gives the period, then the topic: `/leaderboard` (This
week), `/leaderboard/month` or `/leaderboard/all`, each optionally followed by
`/<category>`. Topic slugs are the lowercase, hyphenated category names, such
as `greek-life`. Each filter change adds a browser history entry, and explicit
defaults (`/markets/all`, `/leaderboard/week[/<category>]`) redirect to the
canonical path. Top climbers follows the topic and shows This week for All
time. Hot streaks always shows the overall ranking.

#### Trending Markets

On All, the carousel shows up to four markets. Open markets with bets in the
last 24 hours come first, regardless of when they were created. Rank them by
distinct bettors, then total coins staked in that window, then the most recent
bet, all descending. The lowest market ID breaks remaining ties. A repeat
bettor counts once per market and all their stakes contribute to volume.

Fill spare slots with other open markets created in the last seven days.
Pools of at least 100 coins come first, newest first, then larger pools on
tied dates. Follow with the other recent markets, newest first. If neither
activity nor recent submissions produce any picks, use the largest open pools.
If no markets are open, show the newest public markets with their current status.

#### Sort order

On All, Open Markets starts with up to six markets ranked by the total
Tartan Coins staked on Yes and No, largest first. The ranking considers
every open market across all pages and excludes markets at or past their
closing time. Ties go to the newest market, then the lowest ID. The rest
appear once each, newest first with the lowest ID first on ties. Refreshing
the list ranks the current pools again. Topic views and the other sections
default to newest first.

The white sort icon after the Markets topics opens **Sort markets**, with one
tile each for Size (coins in the pool), Date (closing time) and Yes / No. The
first press on a tile sorts by the largest pool, the soonest closing time or
the highest Yes %; pressing it again alternates with the smallest pool, the
latest closing time or the highest No %. Only one tile is active. A press
applies at once and leaves the panel open, and the sort icon takes the symbol
of the order in effect. Clear returns to the listing order and keeps the
topic. The order is added to the path, such as
`/markets/sports?sort=pool-high`, and is kept when the topic changes. The
values are `pool-high`, `pool-low`, `closing-soon`, `closing-late`, `yes` and
`no`. Each order applies within Open Markets, Markets Pending Resolution and
Closed Markets over every listed market; Trending Markets and Newest Markets
keep their own order. Yes and No percentages compare exact pool shares, and
empty pools and multichoice markets, which have neither, come last. Ties go
to the newest market, then the lowest ID.

### Market URLs

Each market's page has a readable path from its title, such as
`/markets/will-cmu-win-homecoming`. Long titles are shortened to about 45
characters while keeping the details that tell similar markets apart, such
as `/markets/greek-booth-win-overall-carnival-2027`. The slug is set when the
market is created and kept when the title is edited. Repeated titles are
numbered (`-2`, `-3`), and a title that matches another `/markets` path,
such as "Sports", is numbered too, so `/markets/sports` stays the Sports
filter.
Older `/markets/<uuid>` links redirect to the slug path under the same
visibility rules.

### Notifications

The notification menu shows market review, closure, reminders, settlement,
payouts and badge awards. Opening it marks them read. A badge award opens
Rewards, a review request opens the admin review queue at its market, other
market notices open their market, and a notice with no market is plain
text; each row's Delete button removes only that row. Full history and email delivery are tracked in
[#34](https://github.com/tedgershon/Pheme/issues/34) and
[#33](https://github.com/tedgershon/Pheme/issues/33).

### Home page

Home (`/`) features an open market, up to three markets pending resolution,
leaderboard highlights and up to six other popular open markets ordered by
pool size. **Browse all markets** opens the full listing at `/markets`.

### Contact and account deletion

The privacy policy (`/privacy-policy`) and terms of service
(`/terms-of-service`) link to a public contact form at `/contact` for
support, privacy and account-deletion requests. It needs no sign-in. The
backend emails each request to a monitored inbox set in private server
configuration (`POST /api/contact`, [HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md#contact-form-delivery));
the requester's address becomes the Reply-To, and the browser never sees the
inbox's address. An account-deletion request needs no message; before
deleting anything, the operator sends a confirmation request to the
account's `@andrew.cmu.edu` address, which the requester approves. Requests are not stored in
the database.

See [DATA_MODEL.md](DATA_MODEL.md) for persistence details and
[MIGRATIONS.md](MIGRATIONS.md) before provisioning a database.
