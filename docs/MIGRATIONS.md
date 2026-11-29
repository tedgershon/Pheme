# Database migrations

The only executable chain is [supabase/migrations/](../supabase/migrations/).
Supabase records timestamp versions in `supabase_migrations.schema_migrations`.
Files in [backend/supabase/migrations/](../backend/supabase/migrations/) are
archived history and test fixtures. Do not sort or replay them.

| Version | Purpose |
| --- | --- |
| `20261114000000` | Fresh-only baseline from the consolidated snapshot at `c20e0e5`, including avatars, equipped badges, aggregation RPCs and badge RLS. Removes the account-specific super-admin assignment. |
| `20261114000100` | Forward repair: final notification constraints, ownership policies and RPCs; net-worth leaderboard; expired-open proposal handling; nullable `bets.side` for option bets. Supports installations with some or all later patches already applied. |
| `20261115000000` | Operator-only exact-email signup exceptions; no users or roles are seeded. Applies domain enforcement to email changes as well as signup. |
| `20261116000400` | Private pending-review/denied market reads limited to creator/admin; option labels inherit parent visibility. No data or wallet mutations. |
| `20261117000000` | Admin resolution (#31): `AMBIGUOUS` outcome and `refund` ledger type; JWT-bound, creator-excluding `admin_resolve_market` with atomic refunds; `finalize_resolution` refuses `admin_review` outside that path. Widens constraints only; no data changes. |
| `20261117000100` | Dispute submissions (#49): `dispute_submissions` table with existing explanations copied in; `file_dispute` accepts later submissions into an open case and binds the submitter to the JWT; `list_dispute_submissions` (public, anonymised) and `admin_dispute_submissions` (admin) functions. Removes client INSERT on `disputes` (cases open only through `file_dispute`). No wallet or status changes. |
| `20261118000000` | Profile photo removal (#65): `Users can delete own avatar` DELETE policy on `storage.objects`, limited to the user's own `avatars/<user id>/` folder like the upload/update policies. No data changes. |
| `20261123000000` | Renames the wallet column, daily claim RPC, leaderboard balance fields and badge stats key to the Tartan Coin and Steel Baron names. Updates existing badge definitions, earned track keys and equipped badge maps in place. |
| `20261127000000` | Adds binary settlement outcome, payout and refund notifications to the settlement engine, using the existing lifecycle notification deduplication key. |
| `20261127000100` | Adds badge award notifications and a user/track/tier deduplication index. Concurrent badge checks report only the tiers they record. |

Never edit an applied version. Add a new timestamped file for future changes.
The baseline contains initial `CREATE TABLE` statements and must **never** be
replayed on an existing application database.

## Fresh local bootstrap

Install Docker and Node.js, then from the repository root:

```sh
npm ci
npx --no-install supabase start
npx --no-install supabase db reset --local
npx --no-install supabase migration list --local
```

Use the CLI pinned by `package-lock.json` (2.84.5). Avoid unpinned CLI downloads:
CLI 3 has incompatible configuration keys. Allow the Supabase package's
postinstall to install its binary. `db reset --local` destroys data in that
local project; use it only for disposable development databases. No seed file
is required; badge definitions are installed by the baseline. No account is
automatically promoted.

For an empty hosted Supabase project, use the same chain with the normal
linked-project `supabase db push` workflow after reviewing its dry run.
Hosted deployment remains an operator action; the verification below uses
local Supabase, not a production project.

## Initial super-admin

Create and confirm the intended account through Auth first. Ordinary signup
requires `@andrew.cmu.edu`. For an external operator account, approve its exact
email with `scripts/db/allow_signup_email.sql` before signup; see the
[local setup procedure](LOCAL_DEVELOPMENT.md#operator-signup-exception-and-initial-super-admin).
Obtain its UUID from `auth.users`, verify its identity, then run as the database
operator:

```sh
psql -X -v ON_ERROR_STOP=1 -v user_id=CONFIRMED_USER_UUID -f scripts/db/bootstrap_super_admin.sql
```

The script requires an existing confirmed CMU or operator-approved user and profile. It refuses to
promote a different account if a super-admin already exists; repeating the same
assignment is safe. It updates `role`, letting the existing trigger synchronize
`is_admin`, and prints the resulting identity and role. Retain the operator
execution record. Later role changes use the authorized admin workflow. No
bootstrap RPC is exposed to clients.

## Historical reconciliation decisions

- Archived `020_fix_claim_race_condition.sql` depends on `transactions` from
  001 and the `daily_claim` type from 012. The baseline installs it after both,
  then installs capped function 038. The unique index uses the New York calendar
  day; the final function also locks the profile row. Both protections remain.
  Replaying older function 018 would regress the cap.
- Duplicate 007 and 060 prefixes are archive identifiers, not applied versions.
  The obsolete 007 voting file is a no-op. Both 060 aggregation and 060
  notification changes are accounted for in the canonical chain.
- Notification 055/056 permissive insertion policies are superseded by 059.
  The repair installs the final policy state directly, includes 054, 057, 058
  and the idempotent 060 market-notification RPC, and installs 061.
- The separate top-level 021 proposal patch follows the baseline. Top-level
  022 is an old one-time data update and is **not** replayed: existing market
  states must not change merely because the schema is upgraded. Runtime
  lifecycle normalization and `close_expired_markets()` remain responsible
  for closing expired markets. These migrations do not provision a scheduler.
- Archived 031 adds option bets but retains `bets.side NOT NULL` from 001.
  The repair drops that constraint while retaining the side/option check,
  allowing the existing transactional option-bet RPC to work.
- Resolution and balance mutations retain the existing transactional engine
  and dual-track application workflow. This is not a general audit of legacy
  RPC authorization; known API-policy gaps remain in
  [AUTHZ_MATRIX.md](AUTHZ_MATRIX.md).

## Reproducible verification

From the repository root, with Docker running, Python 3.12+ and `npm ci` complete:

```sh
python scripts/db/test_migrations.py
npx --no-install supabase stop --workdir .migration-test --no-backup
```

The harness uses fixed disposable project `pheme-issue36`, a generated config
under `.migration-test/`, and separate ports (API 55321, database 55322). It
never reads application environment files or accepts a remote database URL.
It resets **only that project**, leaving the normal development project alone.
A failed run leaves the project available for inspection.

The same command runs in CI. It bootstraps an empty Supabase project from
the chain and checks:

- the recorded versions match the files and a repeat `migration up` is a no-op;
- signup/domain enforcement, initial grant, binary and option bets, creator
  proposal/dispute window, community vote, settlement and repeat rejection;
- capped claims, New York date boundaries, unique-index enforcement and six
  concurrent claim sessions producing one credit;
- all literal backend RPC names, leaderboard/badge queries, avatar ownership,
  public badge RLS, notification ownership, mark-read/delete and event dedup.
- explicit super-admin bootstrap, retry, unconfirmed-user refusal and refusal
  to replace an existing super-admin.
- operator-approved external signup and confirmed bootstrap, rejection of
  metadata-based bypasses and unapproved email changes, and client/service-role
  denial of access to the exception list.

CI runs the harness on Linux with Python 3.12.

SQL tests call settlement where the backend would invoke it after a resolution
window. They do not claim legacy RPCs independently enforce every application
authorization or timing rule. Backend unit tests cover lifecycle coordination.

For recovery, restore the verified backup or apply a reviewed forward repair.
Do not replay initial table creation, erase migration history, or improvise
balance adjustments outside the transactional engine.

## Governance and accounting repairs (#38)

Apply versions `20261116000000`, `20261116000100`, and `20261116000200` in order.
They enforce dispute/option-bet eligibility, preserve refunded participation via
bet-placement ledger entries, correct option refund pools, and make new community
settlement/rewards atomic. Betting and backroll take market locks before wallet
locks; multi-user credits lock profiles in UUID order.

The last migration adds `private.community_settlements`; clients cannot write its
receipts. It does not infer or replay rewards for previously resolved markets.
Any historic missed/duplicate rewards require a separate audited reconciliation.
No application balances are rewritten by these migrations. Deploy all migrations
before the coordinator change; old coordinators' extra reward call becomes a no-op
for newly completed community settlements. The disposable harness includes forced
reward failure, retries, concurrent settlements/refunds and post-refund eligibility.

## Deploying proposed-market privacy (13.8)

Merge and deploy the API/frontend changes together with migration
`20261116000400_proposed_market_privacy.sql`. Deploy the API first: its JWT
forwarding preserves creator/admin reads once the restrictive SELECT policies
are applied. Until the migration is applied, direct Supabase reads still use
the old public policies even though the API is protected.

For the intended hosted development project, confirm the linked project in
`supabase/.temp/project-ref` against its dashboard, then run from the root:

```sh
npx --no-install supabase migration list --linked
npx --no-install supabase db push --linked --dry-run
npx --no-install supabase db push --linked
```

Review every pending version in the dry run; never replay the baseline on an
existing database. These are operator deployment steps, separate from the
PR's disposable migration tests. No hosted reset or manual data edit is needed.

For a browser smoke check, propose a market as user A, then open `/portfolio`
as user B in a separate browser profile. B must not see A's pending or denied
proposal. In the Network panel, proposals must come from
`/api/portfolio/proposed-markets`, with no pending/denied public-list requests.
A should still see their proposal and its review notes. Check that an admin
can still see both users' proposals in `/admin/review`. Also sign out of A
and into B in the same browser to verify cached private content disappears.

The automated checks cover HTTP ownership/404 contracts, cache clearing and
request cancellation, and real database SELECT policies for anonymous users,
both creators, admins and super-admins on a fresh schema.

## Deploying admin resolution (#31)

Apply `20261117000000_admin_review_resolution.sql` **before** deploying the API
that sends `AMBIGUOUS`; the old function rejects it as an invalid outcome. Use
the same linked-project dry run and push as above. The migration renames the
verified #38 settlement body to `private.settle_binary_market` (not executable
by API roles) behind a new public `finalize_resolution` wrapper, so lifecycle
callers are unchanged. `admin_resolve_market` is no longer executable by
`anon`; the API calls it with the admin's JWT.

[governance_admin_resolution.sql](../supabase/tests/governance_admin_resolution.sql)
covers role/JWT/creator rejection, direct-finalize bypass, wrong state,
YES payout, binary and option AMBIGUOUS refunds, and replay rejection. The
concurrency harness submits six simultaneous AMBIGUOUS calls and requires one
settlement and one refund per bettor.

## Deploying dispute submissions (#49)

Apply `20261117000100_dispute_submissions.sql` **before** deploying the API
that reads `list_dispute_submissions`/`admin_dispute_submissions`; the migration
is additive and the previous API keeps working against it. Use the same
linked-project dry run and push as above. Existing `disputes` rows are copied
into `dispute_submissions` unchanged (the 1,000-character/trim check is added
`NOT VALID`, so legacy text cannot block the upgrade).

[governance_dispute_submissions.sql](../supabase/tests/governance_dispute_submissions.sql)
covers creator rejection, trimming and length limits, JWT-bound filing, one
case per market, unmoved deadlines, duplicate/closed-window/escalated refusals,
bettor filing with voting still refused, public anonymity, admin-only
submitter data and table/function grants. The concurrency harness files eight
overlapping submissions from four users and requires one case and four
submissions.

## Deploying Steel Baron and Tartan Coins

Coordinate this migration with the API and frontend release. Pause traffic to the
old application, review the linked dry run, apply the migration, deploy both
updated services, and then resume traffic. API clients now read
`tartan_coin_balance` and `total_tartan_coins_traded`. Direct database callers
use `claim_daily_tartan_coins(uuid)` and the `steel_baron` badge track key.

Verify a previously equipped balance badge still appears on the leaderboard and
the same profile balance appears in the wallet. Badge UUIDs, tier thresholds,
ledger amounts and claim eligibility carry over.

## Deploying settlement and badge notifications (#35)

After merge, review the [linked-project dry run](HOSTED_DEVELOPMENT.md#connect-and-migrate)
and apply `20261127000000_settlement_notifications.sql` followed by
`20261127000100_badge_award_notifications.sql`. The existing API and
notification menu can display the new events as soon as the migrations apply.
The migrations start delivery for future settlements and badge awards.

On hosted development, resolve a binary market with two bettors on opposite
sides. Check that both see the outcome and market link, and that the winner
sees the amount credited to their wallet. Run a badge check for an eligible
account and repeat it to confirm the earned tier appears once.
