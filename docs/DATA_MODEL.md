# Pheme Data Model

Operator-approved external signup emails live in `private.signup_email_exceptions`
(`email` primary key, `created_at`). The schema is not exposed through the API;
anon, authenticated and service-role clients cannot modify the list. Approval
permits signup but does not grant a role. No exceptions are seeded by migrations.

This describes the repository schema, not a verified deployed database. Exact
constraints and RPC definitions live in `supabase/migrations/`; read
[MIGRATIONS.md](MIGRATIONS.md) for bootstrap.

## Core Entities

### UserProfile

- `id` — UUID, PK, references `auth.users`
- `andrew_id` — unique CMU Andrew ID from the sign-in email; private to its owner and admin workflows, so API roles cannot select it, and it cannot be changed ([AUTHZ_MATRIX.md](AUTHZ_MATRIX.md#public-identity-and-private-andrew-ids))
- `username` — unique public identifier, 3 to 20 lowercase letters or digits; new accounts get a `user<number>` suggestion from `private.username_number`
  - Save-time rule ([#191](https://github.com/tedgershon/Pheme/issues/191)): when a user confirms a username on first sign-in (`POST /api/auth/profile`) or changes it (`PATCH /api/auth/profile`), the API refuses a new name that contains profanity or a slur with 400 `VALIDATION_FAILED`, `Choose a different username. Usernames can't contain profanity or slurs.` Nothing is written, so the previous username stays and first sign-in stays incomplete. The terms and approved exceptions are in [`backend/services/username_terms.py`](../backend/services/username_terms.py), versioned and maintained as its docstring describes; [`backend/services/username_policy.py`](../backend/services/username_policy.py) matches them anywhere in the name, through digits read as letters (`0` o, `1` i or l, `3` e, `4` a, `5` s, `6` g, `7` t, `8` b, `9` g) beside a letter, repeated letters, and digits inserted between two letters. An exception is an exact spelling that clears only a match inside it. The list stays on the server, and the message does not name the term. The API is the only writer: API roles hold no `UPDATE` on `profiles`, and only the service role can set `username`.
  - The rule is checked only when the username changes. Saving an unchanged username, or other profile fields, does not recheck it, and changing the list renames no one. Existing usernames are not scanned.
- `username_confirmed_at` — when the user confirmed their username on first sign-in; null until then
- `display_name` — optional public name, not unique: up to 32 ASCII letters, digits, spaces, periods, underscores or hyphens. The API collapses runs of whitespace and trims the ends, keeps capitalization and punctuation, and stores a blank name as null.
  - Save-time rule ([#194](https://github.com/tedgershon/Pheme/issues/194)): when a user sets or changes a display name on first sign-in (`POST /api/auth/profile`) or in Edit profile (`PATCH /api/auth/profile`), the API refuses one that contains profanity or a slur with 400 `VALIDATION_FAILED`, `Choose a different display name. Display names can't contain profanity or slurs.` It uses the username terms, disguises and exceptions above on a comparison string, the name lowercased without its spaces, periods, underscores and hyphens, so a term matches inside a word or across words (`B.0-llocks`). The comparison string is never stored. An exception may cross a separator only where its spelling has a space: `DISPLAY_NAME_EXCEPTIONS` in `username_terms.py` covers ordinary full names whose join spells a term (`pooja p` for Pooja Patel, `t watson` for Matt Watson), and clears only a match inside that spelling at that word boundary. The username's exceptions and matching are unchanged.
  - The whole request is validated before anything is written, the username first, and one error is returned at a time: a refused display name leaves the stored display name, username and other submitted fields unchanged, and first sign-in stays incomplete. The rule is checked only when the name changes: a name equal to the stored one after whitespace normalization is not rechecked, omitting the field in `PATCH` keeps it, and null or blank clears it without a check. Existing display names are not scanned.
- `tartan_coin_balance` — current coin balance (excludes coins locked in active bets)
- `role` — `'user'`, `'admin'`, or `'super_admin'` (default: `'user'`)
- `avatar_url` ? optional profile image URL in the public `avatars` bucket. The editor uploads to a unique path under the owner's ID that includes the current `avatar_revision`. A PATCH that changes or clears the photo advances the revision and returns the saved revision and the displaced URL. A replacement uploaded against an older revision receives a 409 and can be retried with a new upload. Removal sets the URL to null so the initials fallback shows.
- `avatar_revision` ? owner-visible counter used to order photo changes. A save compares it before updating the profile. The client uses a confirmed revision to clean up prior fixed-name files and abandoned uploads from older revisions, keeping the photo the server still names and uploads that can still be saved. Failed cleanup is recorded per job and account in the browser and retried on Save Changes. Upload and save stay bound to the account that started the operation ([#228](https://github.com/tedgershon/Pheme/issues/228), [#65](https://github.com/tedgershon/Pheme/issues/65)).
- `equipped_badges` — JSONB map of track to equipped badge ID, default `{}`
- `created_at` — timestamp

Purpose:
Stores the identity, wallet state, and role of each user

### LoginStreak

Stored in `private.login_streaks`, outside the publicly readable profile.

- `user_id` — PK, FK to `profiles`; removed with the account
- `current_streak` — consecutive days visited, counted up to `last_active_date`
- `longest_streak` — highest value `current_streak` has reached
- `last_active_date` — latest Eastern-time (America/New_York) date visited

An authenticated `GET /api/auth/me` records the visit through
`record_login_check_in`, which only the API's service credential may call. A
visit on the next day extends the streak, a later one restarts it at 1, and
repeats change nothing. The stored value can be stale between visits, so read it
only through a check-in, which never returns an expired streak as current.
Streaks award no coins.

### Market

- `id` — UUID, PK
- `slug` — unique, URL-safe name from the title, assigned by the database on
  insert (any value the writer sends is replaced) and never changed, so the
  market's page `/markets/<slug>` survives title edits. Only a migration
  reassigns slugs, as `20261205000000` did once for every market. A title whose
  lowercase ASCII words fit in 45 characters keeps them all, joined by
  hyphens. A longer title loses its question framing (`Will`, `Does` and the
  article after it) and filler words (articles, possessive determiners,
  linking verbs, short prepositions), takes short forms (`fraternity or
  sorority` to `greek`, `cross country` to `xc`, `championship` to `title`,
  months and weekdays to three letters, `$30,000` to `30k`, `3:30` to `3m30s`)
  and aims for about 45 characters. Seed labels on teams can drop out of
  long titles, while a predicted rank such as `finish No. 2` keeps its number.
  If the slug is still over 60, it keeps numbers and the words beside them, negations,
  comparisons and opponents, then as many other words from the start as fit.
  `private.market_slug_base` lists every rule; the result is at most 60
  characters before any number and always the same for the same title, and
  titles differing only in a year, a threshold, a comparison or a negation get
  different slugs. Titles that give the same slug get `-2`, `-3` and so on in
  creation order, and a title with no letters or digits uses `market`. It
  never equals `create`, `all`, a topic segment or a UUID, which
  `/markets/<segment>` routes elsewhere
  (`private.market_slug_reserved`; reserve a new category's segment there
  when adding the category)
- `title` — market question/title
- `description` — detailed description
- `creator_id` — FK to `profiles`
- `created_at` — timestamp
- `close_at` — when the market stops accepting bets
- `status` — lifecycle state (see Status Values below)
- `resolution_criteria` — how the market is resolved
- `categories` — one or more of `All` (default), `Buggy`, `Academics`, `Greek Life`,
  `Sports`, `Carnival`, `Clubs`, `Events` and `Dining`, without repeats. `All` means no
  specific topic and is never combined with another category. Omitting the
  category selection defaults to `All` on creation and preserves the current
  list on review. An explicit `categories` list must be nonempty. To clear
  the topics in review, send `["All"]`. The list is
  fixed: the API (`MARKET_CATEGORIES` in `backend/schemas/market.py`) and the
  `markets_categories_check` constraint hold it
- `category` — read-only, generated from the first entry of `categories` for
  clients that expect one value. The API also still accepts a single
  `category`, with `General` as an alias for `All`; sending it together with
  `categories` is rejected. The creator and reviewer can select zero or more topics in the category picker.
  The picker lists only the named topics, because `All` is the browse filter
  for every market; an empty selection is sent as `["All"]`.
- `market_type` — `'binary'` or `'multichoice'`, required with no default; new proposals must be `'binary'`
- `multichoice_type` — `'exclusive'` or `'non_exclusive'` (nullable, required for multichoice)
- `yes_pool_total` — total coins bet on YES (binary markets)
- `no_pool_total` — total coins bet on NO (binary markets)
- `official_source` — source for resolution verification
- `yes_criteria` — what counts as YES (binary markets)
- `no_criteria` — what counts as NO (binary markets)
- `ambiguity_criteria` — how to handle ambiguous outcomes
- `link` — optional URL for additional context (displayed publicly)
- `proposed_outcome` — creator's proposed resolution (`'YES'` or `'NO'`)
- `proposed_at` — when creator proposed resolution
- `dispute_deadline` — deadline for filing disputes after creator proposal
- `resolution_window_end` — community voting deadline; set on close and reset when the creator explicitly starts community resolution
- `resolved_outcome` — final resolution (`'YES'`, `'NO'`, or admin-only `'AMBIGUOUS'`, meaning every stake was refunded)
- `resolved_at` — when market was resolved
- `reviewed_by` — FK to `profiles`, admin who reviewed the market proposal
- `review_date` — when the market was reviewed
- `review_notes` — admin notes/feedback on the proposal
- `admin_proposer_id`, `admin_proposer_name`, `proposal_evidence` — actor, display name at submission and evidence for a 72-hour admin follow-up proposal. Existing creator proposals leave these fields null.
- `backrolled_at` — when the recorded admin backroll completed
- `backrolled_by` — FK to `profiles`, admin who ran the backroll
- `backroll_cutoff_at` — the cutoff that backroll used
- `backroll_bets_cancelled`, `backroll_total_refunded` — the backroll's result

The five backroll fields are all null or all set (`markets_backroll_record_check`).
An unresolved market with null fields remains eligible even if an admin
backrolled it before [migration `20261130000000`](../supabase/migrations/20261130000000_backroll_once_per_market.sql).
The ledger alone cannot reconstruct that history. A backroll that cancelled
no bets wrote no transactions, and refunds shared the `payout` type with
settlement credits.

Purpose:
Stores the market question, timing, pool totals, review state, and settlement state

#### Market Status Values

| Status | Description |
|--------|-------------|
| `pending_review` | Market proposed by user, awaiting admin approval |
| `open` | Approved and accepting bets |
| `closed` | Betting has ended. The creator may start either track. Admin proposals become available after 72 hours on eligible binary markets. |
| `pending_resolution` | Creator proposal with dispute deadline, or community track with no proposed outcome and a voting deadline |
| `disputed` | A dispute has been filed; voter-based adjudication in progress |
| `admin_review` | Escalated to admin for final resolution |
| `resolved` | Market has been resolved; payouts distributed |
| `denied` | Admin denied the market proposal |

### MarketOption (multichoice markets only)

The first release accepts only binary proposals and bets. The schema retains
option data for existing markets and their governed refunds.

- `id` — UUID, PK
- `market_id` — FK to `markets`
- `label` — option text
- `pool_total` — total coins bet on this option
- `sort_order` — display order
- `is_winner` — NULL while open, TRUE/FALSE after resolution
- `created_at` — timestamp

Purpose:
Represents one option in a multichoice market (2–10 options per market)

The SQL multichoice settlement function exists, but the application resolution
path still uses binary outcomes. Option-based settlement integration is tracked
in [#32](https://github.com/tedgershon/Pheme/issues/32). An escalated
multichoice market can currently only be resolved AMBIGUOUS (full refund).

### Bet

- `id` — UUID, PK
- `user_id` — FK to `profiles`
- `market_id` — FK to `markets`
- `side` — `'YES'` or `'NO'` (binary markets; NULL for multichoice)
- `option_id` — FK to `market_options` (multichoice markets; NULL for binary)
- `amount` — coins bet (must be positive)
- `created_at` — timestamp

Constraint: exactly one of `side` or `option_id` must be set.

Purpose:
Represents a single user trade on a market outcome

### ResolutionVote (dispute voting)

- `id` — UUID, PK
- `dispute_id` — FK to `disputes`
- `market_id` — FK to `markets`
- `voter_id` — FK to `profiles`
- `selected_outcome` — `'YES'` or `'NO'`
- `created_at` — timestamp
- Unique constraint: `(dispute_id, voter_id)`

Purpose:
Represents a neutral voter participation record for disputed markets

Dispute votes do not require a currency stake.

### CommunityVote (resolution voting)

- `id` — UUID, PK
- `market_id` — FK to `markets`
- `voter_id` — FK to `profiles`
- `selected_outcome` — `'YES'` or `'NO'`
- `created_at` — timestamp
- Unique constraint: `(market_id, voter_id)`

Purpose:
Represents a community vote during the 24-hour resolution period after market close

### Dispute

- `id` — UUID, PK
- `market_id` — FK to `markets` (unique — one dispute case per market)
- `voting_deadline` — deadline for dispute voting
- `resolved_by_admin` — boolean
- `created_at` — timestamp

Purpose:
The single market-level case for a creator's proposed resolution. It owns the
voting lifecycle (one 48-hour `voting_deadline`, one tally). Every concern,
including the one that opened the case, lives in `DisputeSubmission`.

### DisputeSubmission

- `id` — UUID, PK
- `dispute_id` — FK to `disputes`
- `market_id` — FK to `markets` (denormalized for market-grouped reads)
- `submitter_id` — FK to `profiles`
- `explanation` — trimmed, 1 to 1,000 characters
- `created_at` — timestamp
- Unique constraint: `(dispute_id, submitter_id)` — one concern per user, never amended

Purpose:
Append-only record of each concern filed under a market's dispute. Created
only by `file_dispute`, which locks the market so concurrent submissions and
retries serialize. Additional submissions are accepted while the market is
`disputed` and `now() < disputes.voting_deadline`; they never change deadlines
or status. RLS is enabled with no policies and API roles hold no table grants:
explanations are public via `list_dispute_submissions` (submitters hidden) and
submitter identity is admin-only via `admin_dispute_submissions`.

### Transaction

- `id` — UUID, PK
- `user_id` — FK to `profiles`
- `market_id` — FK to `markets` (nullable)
- `transaction_type` — see types below
- `amount` — signed amount (positive = credit, negative = debit)
- `created_at` — timestamp

Transaction types: `initial_grant`, `bet_placement`, `payout`, `daily_claim`, `resolution_vote_reward`, `refund`

`refund` is written only by AMBIGUOUS admin resolution: one entry per bettor
equal to that bettor's total stake on the market. It is not a gain, so the
payout-based weekly leaderboard ignores it. Earlier refunds (backroll, empty
winning pool) remain `payout` entries.

Purpose:
Append-only audit log tracking wallet-affecting events

Points are not stored. The `private.market_net_results` view sums each user's
`bet_placement`, `payout` and `refund` entries per resolved market on which they
hold a bet, and `get_points_leaderboard` ranks those results by period and
category. Reuse the view for other net-result calculations.
Win streaks are calculated from the same view and are not stored either.

### Notification

- `id` — UUID, PK
- `user_id` — FK to `profiles`
- `type` — the baseline constraint permits `market_approved`, `market_denied`, `market_closed`, `market_resolved`, `payout_received`, `badge_earned`, `system`, `market_submitted` and `resolution_reminder`
- `title` — notification title
- `body` — notification content
- `metadata` — JSONB for flexible data (market_id, badge_id, etc.)
- `market_id` — stored UUID generated from `metadata.market_id` for market-specific notifications
- `is_read` — boolean (default false)
- `created_at` — timestamp

Purpose:
Stores in-app notifications for users

Market events use the lifecycle insert and its partial unique index to
deduplicate by user, type and market. Settlement sends the outcome to the
creator, current bettors, community and dispute voters, and dispute submitters.
It sends each credited bettor one notice with their total settlement payout or
stake refund. Both event types carry the market ID for the notification link.
The database supplies the outcome and the recipient's own credit amount.

Badge award checks send one notice per recorded tier, deduplicated by user,
track and tier. Settlement and badge notices commit with the corresponding
database changes. Delivery errors are logged while the wallet credit or badge
award can still commit. Signed-in users can read only their own notices.

Submitting a market sends each admin and super admin a `market_submitted`
review request. The read policy shows the request only while its market's
stored status is `pending_review` and the recipient is still an admin or super
admin. Once any admin approves or denies the market, the request leaves every recipient's list
and unread count, whether it was read or not and even if it was written after
the review committed. A failed review leaves it visible. The rows stay stored.

### BadgeDefinition

- `id` — UUID, PK
- `track` — track key (`steel_baron`, `oracle`, `architect`, `degen`, or `whale`) used for progress and equipped badges. The rewards API supplies the [display names](PROJECT_SPECS.md#rewards).
- `tier` — 1–5
- `name` — stored tier name (e.g., "Lucky Guess"). Rewards and leaderboard tooltips display this name for both new and previously earned badges. Renames update the row in place by `track` and `tier`, keeping its `id`, so earned and equipped badges pick up the new name.
- `description` — what the badge means
- `threshold` — numeric threshold to earn this badge
- `color` — hex color for badge display
- Unique constraint: `(track, tier)`

Purpose:
Defines the badge system with 5 tracks and 5 tiers each (25 total badges)

### UserBadge

- `id` — UUID, PK
- `user_id` — FK to `profiles`
- `badge_id` — FK to `badge_definitions`
- `track` — same stable track identifier as the badge definition
- `tier` — current tier (highest earned)
- `earned_at` — timestamp
- Unique constraint: `(user_id, track)` — one badge per track per user

Purpose:
Tracks which badges each user has earned (highest tier per track)

## Relationship Summary

- A `UserProfile` can create many `Market` records
- A `UserProfile` can place many `Bet` records
- A `Market` can have many `Bet` records
- A `Market` (multichoice) can have many `MarketOption` records (2–10)
- A `Bet` on a multichoice market references one `MarketOption`
- A disputed `Market` can have many `ResolutionVote` records
- A closed `Market` can have many `CommunityVote` records
- A `Market` can have at most one `Dispute`
- A `Dispute` can have many `DisputeSubmission` records (one per user)
- A `UserProfile` can have many `Transaction` records
- A `UserProfile` can have many `Notification` records
- A `UserProfile` can have many `UserBadge` records (one per track)
- A `UserBadge` references one `BadgeDefinition`

## Modeling Notes

- `Market.status` captures the full lifecycle: `pending_review` → `open` → `closed` → resolution → `resolved` (or `denied`)
- `Bet.side` captures `YES` or `NO` for binary markets; `Bet.option_id` captures the chosen option for multichoice markets
- `Transaction.transaction_type` distinguishes wallet events: initial grant, bet placement, payout, daily claim, resolution vote reward, and ambiguous-outcome refund
- Portfolio state is derived from `Bet` and `Transaction` records
- The `role` column on `profiles` is the only source of access-control roles
- Community votes (resolution voting) are separate from resolution votes (dispute voting) to support the dual-track resolution model
- Badge progression within a track replaces the previous badge (only the highest tier is stored)

## Access and transaction boundaries

- RLS policies live in the SQL history. Public profile/market data and
  owner-scoped wallet/notification data have different rules; API authorization
  policy is in [AUTHZ_MATRIX.md](AUTHZ_MATRIX.md).
- Pending-review and denied markets are readable only by their creator or an
  admin/super-admin, including via direct Supabase SELECT. Market options inherit
  the parent market SELECT policy. Other market states remain public.
- Labels such as "internal criteria" in a form do not guarantee confidentiality.
  Market response models include source and criteria fields; review serialization
  and database policy before describing any field as admin-only.
- The ledger records signed wallet changes. Voting never stakes coins; winning
  community voters receive `resolution_vote_reward` entries.
- Balance and ledger changes must stay together in transactional RPCs; verify
  retry and concurrency behavior when changing the lifecycle engine. Community
  voter rewards are paid only inside the settlement transaction, and no API role
  can call the reward routine.
- Browser database roles read the rows RLS permits and cannot insert markets or
  bets. Wallet, review and lifecycle functions that take a server-validated actor
  require the backend service credential. User-bound dispute and admin
  adjudication functions verify the forwarded identity.
- The API runs each database request as the identity its route names:
  anonymous, the signed-in caller (only after Supabase Auth accepts the token)
  or the service role. See [Database identity](../backend/README.md#database-identity).
