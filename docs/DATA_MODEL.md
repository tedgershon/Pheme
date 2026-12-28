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

Stores the identity, wallet state and role of each user.

#### Fields

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key, references `auth.users` |
| `andrew_id` | `text` | Unique, immutable CMU Andrew ID from the sign-in email |
| `username` | `text` | Unique public identifier of 3–20 lowercase letters or digits |
| `username_confirmed_at` | `timestamptz` | First sign-in username confirmation time, null until confirmed |
| `display_name` | `text` | Optional public name, up to 32 characters. Names can repeat. |
| `tartan_coin_balance` | `numeric` | Current coin balance (excludes coins locked in active bets) |
| `role` | `text` | `'user'`, `'admin'`, or `'super_admin'` (default: `'user'`) |
| `avatar_url` | `text` | Optional photo URL in the public `avatars` bucket |
| `avatar_revision` | `integer` | Owner-visible counter for ordering photo changes |
| `equipped_badges` | `jsonb` | Track to equipped badge ID, default `{}` |
| `created_at` | `timestamptz` | Creation time |

#### Username and display-name validation

New accounts get a `user<number>` suggestion from `private.username_number`.
First sign-in (`POST /api/auth/profile`) and profile edits
(`PATCH /api/auth/profile`) validate the entire request before writing.
The API checks the username first and returns one error at a time. A refusal
leaves all fields unchanged and first sign-in incomplete.

| Field | When checked | HTTP 400 `VALIDATION_FAILED` message |
| --- | --- | --- |
| [Username](https://github.com/tedgershon/Pheme/issues/191) | On confirmation or change | `Choose a different username. Usernames can't contain profanity or slurs.` |
| [Display name](https://github.com/tedgershon/Pheme/issues/194) | On setting or changing the normalized name | `Choose a different display name. Display names can't contain profanity or slurs.` |

The API skips unchanged names. Updates to the terms list neither scan nor
rename existing accounts. The list stays on the server and errors never
name the matched term.

- **Matching.** [`backend/services/username_terms.py`](../backend/services/username_terms.py)
  documents how to version and maintain terms and exceptions.
  [`backend/services/username_policy.py`](../backend/services/username_policy.py)
  checks anywhere in a name, including repeated letters and digits inserted
  between letters. Beside a letter, digits can stand for letters
  (`0` o, `1` i or l, `3` e, `4` a, `5` s, `6` g, `7` t, `8` b, `9` g).
  An exact exception clears only matches inside its spelling.
- **Display name storage.** Accept ASCII letters, digits, spaces, periods,
  underscores and hyphens. Trim and collapse whitespace, preserving case
  and punctuation. Omitting the field in `PATCH` preserves it. Null or blank
  clears it without a check.
- **Display name comparison.** Apply the username rules to a temporary
  lowercase string without spaces, periods, underscores or hyphens. This
  catches matches across words (`B.0-llocks`). Never store the comparison
  string. An exception can cross a separator only at a space in its spelling.
  `DISPLAY_NAME_EXCEPTIONS` in `username_terms.py` exempts only the matching
  word boundary (`pooja p` for Pooja Patel, `t watson` for Matt Watson).
  Username matching and exceptions stay unchanged.

#### Avatar updates and concurrency

1. Upload to a unique path under the owner's ID containing the current
   `avatar_revision`. Keep the upload and save bound to the initiating account.
2. Compare the revision before saving. A `PATCH` that changes or clears the
   photo increments it and returns the saved revision and displaced URL.
   Removal sets the URL to null and shows initials. A stale replacement
   receives HTTP 409 and can retry with a new upload.
3. Use a confirmed revision to remove prior fixed-name files and abandoned
   uploads from older revisions. Keep the current photo and uploads that can
   still be saved. The browser records failed cleanup by job and account and
   retries on Save Changes ([#228](https://github.com/tedgershon/Pheme/issues/228),
   [#65](https://github.com/tedgershon/Pheme/issues/65)).

#### Access restrictions

The [Andrew ID](AUTHZ_MATRIX.md#public-identity-and-private-andrew-ids) is
private to its owner and admin workflows. API roles cannot select it and
have no direct `UPDATE` on `profiles`. Only the API using the service role
can set `username`.

### LoginStreak

Stored in `private.login_streaks`, outside the publicly readable profile.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `user_id` | `uuid` | Primary key, FK to `profiles`. Removed with the account |
| `current_streak` | `integer` | Consecutive days visited, counted up to `last_active_date` |
| `longest_streak` | `integer` | Highest value `current_streak` has reached |
| `last_active_date` | `date` | Latest Eastern-time (America/New_York) date visited |

An authenticated `GET /api/auth/me` records the visit through
`record_login_check_in`, which only the API's service credential may call. A
visit on the next day extends the streak, a later one restarts it at 1, and
repeats change nothing. The stored value can be stale between visits, so read it
only through a check-in, which never returns an expired streak as current.
Streaks award no coins.

### Market

Stores the market question, timing, pools, review and settlement state.

#### Market fields

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `slug` | `text` | Unique, URL-safe name assigned on insert and preserved across title edits |
| `title` | `text` | Market question/title |
| `description` | `text` | Detailed description |
| `creator_id` | `uuid` | FK to `profiles` |
| `created_at` | `timestamptz` | Creation time |
| `close_at` | `timestamptz` | When the market stops accepting bets |
| `status` | `text` | [Lifecycle state](#market-status-values) |
| `resolution_criteria` | `text` | How the market is resolved |
| `categories` | `text[]` | Nonempty list of distinct topics, default `["All"]` |
| `category` | `text` | Read-only, generated from the first entry of `categories` |
| `market_type` | `text` | `'binary'` or `'multichoice'`, required without a default. New proposals must be `'binary'`. |
| `multichoice_type` | `text` | `'exclusive'` or `'non_exclusive'` (nullable, required for multichoice) |
| `yes_pool_total` | `numeric` | Total coins bet on YES (binary markets) |
| `no_pool_total` | `numeric` | Total coins bet on NO (binary markets) |
| `official_source` | `text` | Source for resolution verification |
| `yes_criteria` | `text` | What counts as YES (binary markets) |
| `no_criteria` | `text` | What counts as NO (binary markets) |
| `ambiguity_criteria` | `text` | How to handle ambiguous outcomes |
| `link` | `text` | Optional URL for additional context (displayed publicly) |

#### Review and resolution fields

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `reviewed_by` | `uuid` | FK to `profiles`, admin who reviewed the market proposal |
| `review_date` | `timestamptz` | When the market was reviewed |
| `review_notes` | `text` | Admin notes/feedback on the proposal |
| `proposed_outcome` | `text` | Proposed resolution (`'YES'` or `'NO'`) |
| `proposed_at` | `timestamptz` | When the outcome was proposed |
| `dispute_deadline` | `timestamptz` | Deadline for disputing a proposal |
| `admin_proposer_id` | `uuid` | Admin who made a follow-up proposal after 72 hours, FK to `profiles` |
| `admin_proposer_name` | `text` | Admin display name at submission |
| `proposal_evidence` | `text` | Evidence for the admin follow-up proposal |
| `resolution_window_end` | `timestamptz` | Community voting deadline set on close and reset when the creator explicitly starts community resolution |
| `resolved_outcome` | `text` | Final resolution (`'YES'`, `'NO'`, or admin-only `'AMBIGUOUS'`, meaning every stake was refunded) |
| `resolved_at` | `timestamptz` | When the market was resolved |
| `resolved_automatically` | `boolean` | Whether settlement occurred outside admin adjudication |
| `resolution_reminder_sent_at` | `timestamptz` | Last resolution reminder, used to space reminders at least 24 hours apart |

Creator proposals leave the three admin follow-up fields null.

#### Backroll fields

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `backrolled_at` | `timestamptz` | When the recorded admin backroll completed |
| `backrolled_by` | `uuid` | FK to `profiles`, admin who ran the backroll |
| `backroll_cutoff_at` | `timestamptz` | The cutoff that backroll used |
| `backroll_bets_cancelled` | `integer` | Number of bets cancelled |
| `backroll_total_refunded` | `numeric` | Total coins refunded |

The five backroll fields are all null or all set (`markets_backroll_record_check`).
An unresolved market with null fields remains eligible even if an admin
backrolled it before [migration `20261130000000`](../supabase/migrations/20261130000000_backroll_once_per_market.sql).
The ledger alone cannot reconstruct that history. A backroll that cancelled
no bets wrote no transactions, and refunds shared the `payout` type with
settlement credits.

#### Market slugs

The database assigns a unique, URL-safe `slug` from the title on insert,
replacing any value the writer sends. The URL `/markets/<slug>` survives
title edits. Only a migration reassigns slugs, as `20261205000000` did once
for every market.

**Shortening.** A title whose lowercase ASCII words fit in 45 characters
keeps them all, joined by hyphens. A longer title loses its question framing
(`Will`, `Does` and the article after it) and filler words (articles,
possessive determiners, linking verbs, short prepositions). It uses short
forms (`fraternity or sorority` to `greek`, `cross country` to `xc`,
`championship` to `title`, months and weekdays to three letters, `$30,000`
to `30k`, `3:30` to `3m30s`) and aims for about 45 characters.

Seed labels on teams can drop out of long titles, while a predicted rank such as `finish No. 2` keeps its number.
If the slug is still over 60, it keeps numbers and the words beside them, negations,
comparisons and opponents, then as many other words from the start as fit.
`private.market_slug_base` lists every rule. The result is at most 60
characters before any number and always the same for the same title, and
titles differing only in a year, a threshold, a comparison or a negation get
different slugs.

**Collisions.** Titles that give the same slug get `-2`, `-3` and so on in
creation order. A title with no letters or digits uses `market`. A slug
never equals `create`, `all`, a topic segment or a UUID, which
`/markets/<segment>` routes elsewhere. Reserve new category segments in
`private.market_slug_reserved`.

#### Market categories

- **Allowed values.** `All` (default), `Buggy`, `Academics`, `Greek Life`,
  `Sports`, `Carnival`, `Clubs`, `Events` and `Dining`. `All` means no specific
  topic and cannot be combined with another category. Keep `MARKET_CATEGORIES`
  in `backend/schemas/market.py` and `markets_categories_check` in sync.
- **Creating and reviewing.** Omitting categories on creation defaults to
  `All`. Omitting them on review preserves the list. An explicit `categories`
  list must be nonempty. Send `["All"]` to clear topics. The creator and
  reviewer can select zero or more named topics in the picker. It sends an
  empty selection as `["All"]` because `All` is the browse filter for every market.
- **Single category clients.** The API still accepts `category`, with
  `General` as an alias for `All`. Sending both `category` and `categories`
  is rejected.

#### Market Status Values

| Status | Description |
|--------|-------------|
| `pending_review` | Market proposed by user, awaiting admin approval |
| `open` | Approved and accepting bets |
| `closed` | Betting has ended. The creator may start either track. Admin proposals become available after 72 hours on eligible binary markets. |
| `pending_resolution` | Creator or admin proposal with a dispute deadline, or community voting with no proposal and a voting deadline |
| `disputed` | A dispute has been filed; voter-based adjudication in progress |
| `admin_review` | Escalated to admin for final resolution |
| `resolved` | Market has been resolved; payouts distributed |
| `denied` | Admin denied the market proposal |

### MarketOption (multichoice markets only)

The first release accepts only binary proposals and bets. The schema retains
option data for existing markets and their governed refunds.

Each option represents one of 2–10 choices in a multichoice market.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `market_id` | `uuid` | FK to `markets` |
| `label` | `text` | Option text |
| `pool_total` | `numeric` | Total coins bet on this option |
| `sort_order` | `integer` | Display order |
| `is_winner` | `boolean` | NULL while open, TRUE/FALSE after resolution |
| `created_at` | `timestamptz` | Creation time |

The SQL multichoice settlement function exists, but the application resolution
path still uses binary outcomes. Option-based settlement integration is tracked
in [#32](https://github.com/tedgershon/Pheme/issues/32). An escalated
multichoice market can currently only be resolved AMBIGUOUS (full refund).

### Bet

Each trade selects exactly one of `side` or `option_id`.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `user_id` | `uuid` | FK to `profiles` |
| `market_id` | `uuid` | FK to `markets` |
| `side` | `text` | `'YES'` or `'NO'` (binary markets, NULL for multichoice) |
| `option_id` | `uuid` | FK to `market_options` (multichoice markets, NULL for binary) |
| `amount` | `numeric` | Coins bet (must be positive) |
| `created_at` | `timestamptz` | Creation time |

### ResolutionVote (dispute voting)

A neutral voter may cast one vote per dispute without staking coins.
The unique key is `(dispute_id, voter_id)`.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `dispute_id` | `uuid` | FK to `disputes` |
| `market_id` | `uuid` | FK to `markets` |
| `voter_id` | `uuid` | FK to `profiles` |
| `selected_outcome` | `text` | `'YES'` or `'NO'` |
| `created_at` | `timestamptz` | Creation time |

### CommunityVote (resolution voting)

Each voter can vote once during the 24-hour community resolution window.
The unique key is `(market_id, voter_id)`.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `market_id` | `uuid` | FK to `markets` |
| `voter_id` | `uuid` | FK to `profiles` |
| `selected_outcome` | `text` | `'YES'` or `'NO'` |
| `created_at` | `timestamptz` | Creation time |

### Dispute

One case per market owns the voting lifecycle for a disputed proposal
(one 48-hour `voting_deadline`, one tally). Every concern, including the
one that opened the case, lives in `DisputeSubmission`.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `market_id` | `uuid` | FK to `markets` (unique — one dispute case per market) |
| `voting_deadline` | `timestamptz` | Deadline for dispute voting |
| `resolved_by_admin` | `boolean` | Whether an admin resolved the dispute |
| `created_at` | `timestamptz` | Creation time |

### DisputeSubmission

Each submission is append-only. The unique key `(dispute_id, submitter_id)`
allows one concern per user per dispute, with no amendments.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `dispute_id` | `uuid` | FK to `disputes` |
| `market_id` | `uuid` | FK to `markets` (denormalized for market-grouped reads) |
| `submitter_id` | `uuid` | FK to `profiles` |
| `explanation` | `text` | Trimmed, 1 to 1,000 characters |
| `created_at` | `timestamptz` | Creation time |

Only `file_dispute` creates submissions. It locks the market to serialize
concurrent submissions and retries. Additional submissions require status
`disputed` and `now() < disputes.voting_deadline`. They never change
deadlines or status.

RLS is enabled with no policies. API roles hold no table grants. Explanations
are public via `list_dispute_submissions` (submitters hidden). Only admins
can see submitter identity via `admin_dispute_submissions`.

### Transaction

An append-only audit log tracks wallet changes.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `user_id` | `uuid` | FK to `profiles` |
| `market_id` | `uuid` | FK to `markets` (nullable) |
| `transaction_type` | `text` | See types below |
| `amount` | `numeric` | Signed amount (positive = credit, negative = debit) |
| `created_at` | `timestamptz` | Creation time |

#### Transaction types

The ledger accepts `initial_grant`, `bet_placement`, `payout`, `daily_claim`,
`resolution_vote_reward` and `refund`.

`refund` is written only by AMBIGUOUS admin resolution: one entry per bettor
equal to that bettor's total stake on the market. It is not a gain, so the
payout-based weekly leaderboard ignores it. Earlier refunds (backroll, empty
winning pool) remain `payout` entries.

#### Derived rankings

Points are not stored. The `private.market_net_results` view sums each user's
`bet_placement`, `payout` and `refund` entries per resolved market on which they
hold a bet, and `get_points_leaderboard` ranks those results by period and
category. Reuse the view for other net-result calculations.
Win streaks are calculated from the same view and are not stored either.

### Notification

Each row stores an in-app notification for one user.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `user_id` | `uuid` | FK to `profiles` |
| `type` | `text` | Event type constrained by the baseline |
| `title` | `text` | Notification title |
| `body` | `text` | Notification content |
| `metadata` | `jsonb` | Event details such as `market_id` and `badge_id` |
| `market_id` | `uuid` | Stored UUID generated from `metadata.market_id` for market-specific notifications |
| `is_read` | `boolean` | Defaults to false |
| `created_at` | `timestamptz` | Creation time |

The baseline permits `market_approved`, `market_denied`, `market_closed`,
`market_resolved`, `payout_received`, `badge_earned`, `system`,
`market_submitted` and `resolution_reminder`.

#### Delivery and visibility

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

The catalog defines 25 badges across five tracks with five tiers each.
The unique key is `(track, tier)`.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `track` | `text` | Stable key used for progress and equipped badges |
| `tier` | `integer` | 1–5 |
| `name` | `text` | Stored tier name, such as "Lucky Guess" |
| `description` | `text` | What the badge means |
| `threshold` | `numeric` | Numeric threshold to earn this badge |
| `color` | `text` | Hex color for badge display |

Track keys are `steel_baron`, `oracle`, `architect`, `degen` and `whale`.
The rewards API supplies the [display names](PROJECT_SPECS.md#rewards).
Renames update the row in place by `track` and `tier`, preserving its `id`.
Rewards and leaderboard tooltips show the current name for newly earned,
previously earned and equipped badges.

### UserBadge

The unique key `(user_id, track)` keeps one badge per user per track,
at the highest tier earned.

| Field | Type | Meaning and constraints |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `user_id` | `uuid` | FK to `profiles` |
| `badge_id` | `uuid` | FK to `badge_definitions` |
| `track` | `text` | Same stable track identifier as the badge definition |
| `tier` | `integer` | Current tier (highest earned) |
| `earned_at` | `timestamptz` | When the user earned the badge |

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
