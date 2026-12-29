# Database migrations

The only executable chain is [supabase/migrations/](../supabase/migrations/).
Supabase records timestamp versions in `supabase_migrations.schema_migrations`.

## Migration safety

- For routine setup, use [fresh local bootstrap](#fresh-local-bootstrap).
  For SQL changes, run [reproducible verification](#reproducible-verification)
  on the disposable project.
- Never reset a hosted database. Hosted deployment is an operator action.
  Before every `supabase db push --linked`, run `supabase db push --linked --dry-run`.
  Follow [Connect and migrate](HOSTED_DEVELOPMENT.md#connect-and-migrate)
  to verify the project reference and pending versions. Check the
  [migration history](#migration-history) for deployment order and data changes.
- For recovery, restore the verified backup or apply a reviewed forward repair.
  Do not replay initial table creation, erase migration history, or improvise
  balance adjustments outside the transactional engine.

The baseline replaces the earlier chain (`20261114000000` to `20261128000000`).
For a hosted database with versions from that chain, see
[Projects created before the baseline](HOSTED_DEVELOPMENT.md#projects-created-before-the-baseline).

## Immutable migrations

A migration SQL file merged to `main` is immutable: do not edit, delete, rename
or replace it. New work adds a timestamped file under
[supabase/migrations/](../supabase/migrations/). A migration first introduced
in the current PR may be revised before it merges, unless it has already been
applied to a database: never edit an applied version.
The baseline contains initial `CREATE TABLE` statements and must **never** be
replayed on an existing application database.

CI checks this on every PR to `main`, before the fresh-database run. To run the
same check, commit your work, then from the repository root:

```sh
git fetch origin main
python scripts/db/check_migrations_immutable.py --base origin/main
```

In a fork clone, use `upstream` in both commands. The check reads Git history
only, so it needs no Docker or database credentials, and it cannot tell whether
a migration has been applied anywhere. It compares committed `HEAD` with its
merge base, so uncommitted edits are not checked. CI also tests the check itself
with `python scripts/db/test_check_migrations_immutable.py`.

A new migration that redefines a function the settlement model describes
(Tracked code in the [verify-settlement skill](../.agents/skills/verify-settlement/SKILL.md#tracked-code))
fails `python scripts/skill_upkeep.py check` until that table names the new
definition. In the same PR, follow the skill's
[upkeep procedure](../.agents/skills/verify-settlement/UPKEEP.md): it rereads
the guards and locks, updates the model and reruns the checker and the replay.

## Fresh local bootstrap

A new local database applies the whole chain when it starts, so routine setup
needs no reset. Follow
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#manual-development).

To rebuild the `pheme` database from scratch, which deletes its users, markets,
balances and other data, start `pheme` and run from the repository root:

```sh
python scripts/db/stack_lock.py run --project pheme -- node_modules/supabase/bin/supabase db reset --local
npx --no-install supabase migration list --local
```

Run the second command with `SUPABASE_PROJECT_ID` unset. The Local and Remote
columns should then match for every file. Use the CLI pinned by
`package-lock.json` (2.84.5); CLI 3 has incompatible configuration keys. No
seed file is required, since the baseline installs the badge definitions, and
no account is promoted automatically.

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
assignment is safe. It updates `role` and prints the resulting identity and
role. Retain the operator
execution record. Later role changes use the authorized admin workflow. No
bootstrap RPC is exposed to clients.

## Reproducible verification

[Run the harness](#running-the-harness) · [Add a SQL test](#adding-a-sql-test) ·
[Check coverage](#what-the-harness-checks) · [Project ownership](#project-ownership) ·
[Recover an interrupted run](#interrupted-runs-and-recovery)

### Running the harness

From the repository root, with Docker running and `npm run setup` complete,
run the harness:

```sh
npm run test:db
```

This runs `scripts/db/test_migrations.py --cleanup` on the disposable
`pheme-migrations` project. It resets **only that project**. The harness
uses a generated config under `.migration-test/` and separate ports (API
55321, database 55322, test inbox 55324 and SMTP 55325). It never reads
application environment files or accepts a remote database URL.

| Result | What happens to the project |
| --- | --- |
| Pass | The harness deletes a project it started before releasing its claim. A pre-existing project stays. |
| Failure | The project stays for inspection. The harness prints the delete command only after the first confirmed reset. |
| `npm run test:db -- --keep` or direct `python scripts/db/test_migrations.py` | Without `--cleanup` the project always stays. |

Before deletion the harness detaches the claim holder so the stop also
removes the network. A refused claim, failed migration staging or unconfirmed
reset prints no delete command. [Check ownership and pending writes](#interrupted-runs-and-recovery)
before retrying. Delete the project only if you started it and nobody else
has reused it.

```sh
python scripts/db/stack_lock.py run --project pheme-migrations -- node_modules/supabase/bin/supabase stop --workdir .migration-test --no-backup
```

### Upgrading from `pheme-issue36`

The old project uses the same ports.
If it is running, the harness stops before rewriting the generated config.
Wait for any other run to finish. If you own the old stack, run the command
below from the checkout that started it, then retry the harness. This keeps
the old database and storage volumes. The new project starts fresh.

```sh
python scripts/db/stack_lock.py run --project pheme-issue36 -- node_modules/supabase/bin/supabase stop --workdir .migration-test
```

### Adding a SQL test

Put it anywhere under `supabase/tests/` with a `.sql` extension; the harness
finds it and runs it, in name order, on the fully migrated database. End it
with `ROLLBACK` so that later checks see none of its rows. The only scripts not
run on their own are those listed in
[test_migrations.py](../scripts/db/test_migrations.py):

- `FIXTURES`: included by a test with `\ir`, never run alone.
- `UPGRADE_SCRIPTS`: need a partly migrated schema, so an upgrade check runs
  each one with `run_sql_test()`. There are none today.

The harness prints each test as it passes, then the file counts, and fails if
any SQL file there never reached the database.

The checks are partly Python `assert` statements, so the harness refuses `-O`
and `PYTHONOPTIMIZE`. It also refuses to start unless the generated
configuration names `pheme-migrations`. After changing these safeguards, run
`python scripts/db/test_sql_harness.py`, which needs no Docker.

### What the harness checks

CI runs `python scripts/db/test_migrations.py` too.
[test_migrations.py](../scripts/db/test_migrations.py) and the SQL under
[supabase/tests/](../supabase/tests/) define what it checks:

- **Bootstrap:** an empty Supabase project built from the whole chain records
  the expected versions, and applying it again changes nothing.
- **Upgrades:** selected migrations are applied over data from an earlier
  version to check how existing rows carry over.
- **Transactions:** balances, the ledger, settlement, privileges and
  concurrent requests are exercised in the database itself.
- **Error reasons:** `supabase/tests/bet_error_reasons.sql` raises each
  `place_bet` refusal and checks its SQLSTATE, message and `pheme.reason=`
  detail, and fails when a `RAISE EXCEPTION` in the function has no reason.
  A new domain refusal follows the
  [database error reason contract](OBSERVABILITY.md#database-error-reasons).
- **Settlement replay:** one settlement from the bounded model
  (`scripts/formal/settlement_trace.json`) runs step by step in separate
  sessions with real lock waits, and must match the model after each step
  ([verify-settlement skill](../.agents/skills/verify-settlement/SKILL.md)).

CI runs the harness on Linux with Python 3.12.

SQL tests call settlement where the backend would invoke it after a resolution
window. They do not claim legacy RPCs independently enforce every application
authorization or timing rule. Backend unit tests cover lifecycle coordination.

### Project ownership

The harness, browser suite and local stop command reserve the actual Docker
project before they run. All clients of one engine, including Windows, WSL and
other clones, contend for the same container name. Docker pulls
`python:3.12-alpine` on first use. A busy project reports the holder's purpose,
PID and checkout. Each CI runner has its own engine and performs its usual
teardown.

The wrapper sets `SUPABASE_PROJECT_ID` from the claim and passes the same
`--project-id` to `supabase stop`. The local CLI uses the generated configuration
for ports. Only `SUPABASE_INTERNAL_IMAGE_REGISTRY` is carried over from the
shell's `SUPABASE_*` settings. Do not pass `--all` or another project ID.

For disposable verification stacks, the browser reservation also checks the
checkout's recorded run ID against the Docker ownership volume. A mismatched
project name or ownership record aborts before fixture provisioning. The
verification skill describes how to reuse the original checkout's stack from
a failure-signal worktree.

#### Browser and application writes

The Playwright runner coordinates the session on a dynamically published
loopback port. Global fixture setup and each worker open their own writer
connections. Each writer tracks every request that may write: all API
requests except CORS preflights, because `GET /api/auth/me` records a login
check-in and market, resolution and admin reads apply due lifecycle
transitions, and every Supabase request except reads. Pages send these
requests through their worker (`frontend/e2e/support/browser-writes.ts`), so
a page that aborts a request, navigates away or closes does not end the wait
for its response. Setup confirms completion after provisioning settles.
Workers wait for outstanding writes after the last test's cleanup and
afterAll hooks, for at most the test timeout, and confirm only once each one
has answered. An idle runner can disconnect safely.

A writer that disappears without confirming completion, or a write that
loses its response after the server may have accepted it, leaves the project
unavailable for automatic reuse. A request refused before it was sent, such
as one to a stopped backend, does not. The holder then answers every later
writer `uncertain` and tells the runner, which stops the remaining tests as
Ctrl+C does: Playwright skips them, then runs teardown and writes its
reports. The run's message names the ownership container, and a worker
lists the writes it could not confirm.

The worker also covers contexts created through the `browser` fixture,
the `request` fixture, `context.request` and Mailpit cleanup. Send test
writes through the fixtures in `frontend/e2e/fixtures.ts`.

Playwright preloads `frontend/e2e/support/next-writes.cjs` in the managed
Next.js process. Each potentially mutating server-side fetch opens a writer
before dispatch and confirms after the full response. This includes the
root layout's `GET /api/auth/me`, market prefetches and Auth token exchanges.
If teardown kills the server during a write, the holder requires manual
recovery. The preload shares the worker's HTTP policy and claim protocol.
It only covers Node fetches in processes launched with that preload.
Externally started servers, including those on CI's dedicated runner,
manage their own server-side requests. Use managed servers for local runs
that share a Docker engine with other verification clients.

#### Supabase and SQL commands

A separate Python process waits for each Supabase command, even if the
harness dies. Only successful completion of a mutating CLI command confirms
that writer. A failure before launch or a failed read-only status probe can
release normally. The harness also joins the ownership container to the
disposable Supabase network. Each SQL
invocation uses the database image's Bash to confirm completion after psql
exits, even when the host Docker client is killed.

### Interrupted runs and recovery

Docker assigns the project-specific ownership name at creation. If startup
is interrupted before Docker starts the container, a retry after 60 seconds
starts its expiry timer. A running holder with no initial connection expires
after 60 seconds. Once all commands have confirmed completion and the last
writer disconnects, or startup expires without a writer, the container exits
with status 42 and a subsequent claimant can remove it by ID.

An interrupted or failed Supabase command can leave a stop, restart or
removal running in Docker. A killed browser writer or a lost HTTP response
can leave an API or fixture write pending. In these cases, or if the
ownership container stops abnormally, automatic acquisition refuses the
project. Check the named run and its workers on the clients sharing this
engine. Confirm that Docker operations have settled and that the local API
and database have finished processing outstanding requests: the backend's
log shows a response for each request the worker listed, and the
project's database runs none of the run's statements:

```sh
docker exec supabase_db_<project> psql -U postgres -c "select pid, state, query from pg_stat_activity where state <> 'idle' and pid <> pg_backend_pid()"
```

Process exit alone does not establish this. Once the work has finished,
remove only the stopped ownership container with
`docker rm <container-ID-from-error>` and retry.

## Migration history

| Version | Purpose |
| --- | --- |
| `20261129000000` | Baseline: the complete current schema, transactional betting and settlement engine, row-level security, exact API-role privileges, Auth signup hooks, the avatar bucket and the badge catalog. |
| `20261130000000` | `admin_backroll_market` records the first successful backroll after this migration and rejects repeats under the market row lock. Earlier backrolls are not backfilled. |
| `20261130000100` | Replaces the single `markets.category` with a `categories` list from a fixed set and keeps `category` as a generated first value. Values differing only in case or spacing take the listed spelling; all others, including `General`, become `All`, with a warning for each changed value. Preview them with the query in the file before pushing. Deploy the backend with this migration: the earlier backend cannot create markets against it. |
| `20261130000200` | Adds the points rankings: the `private.market_net_results` view, period and standings helpers and the public `get_points_leaderboard` function. Changes no data. |
| `20261130000300` | Adds the public `get_top_climbers` function. Changes no data. |
| `20261130000400` | Updates the market and leaderboard topics. Markets keep Academics where present and otherwise default to All when their previous topics retire. |
| `20261130000500` | Adds daily login streaks: the `private.login_streaks` table and the service-only `record_login_check_in` function. Past visits are not backfilled. |
| `20261130000600` | Adds win streaks: `private.win_streaks`, the public `get_win_streak_leaderboard` function and the service-only `get_user_win_streak`. Changes no data. |
| `20261130000700` | Gives the badge tiers their CMU names, renaming each `badge_definitions` row in place by track and tier. IDs, thresholds, colors, descriptions and award rules are unchanged, so earned and equipped badges show the new names. Fails unless all 25 rows are renamed. Notifications already sent keep their original names. |
| `20261201000000` | Adds the unique, immutable `markets.slug` for readable market URLs (#138). Existing markets are backfilled oldest first, and an insert trigger assigns new ones from the title; numbered suffixes keep duplicate titles apart, and slugs that `/markets` uses for the create form, the All filter, topics or UUIDs are skipped. Deploy the backend with this migration and before the frontend that links by slug. |
| `20261204000000` | Shows a `market_submitted` review request in the notification list and unread count only while its market is `pending_review` (#145), by replacing the notifications read policy. Existing requests for reviewed markets are hidden; no rows change, and the service role still reads them. |
| `20261204000100` | Requires the recipient of a pending review request to hold the current admin or super admin role, including when the recipient created the proposal. |
| `20261205000000` | Shortens slugs for long market titles (#162): titles whose words fit in 45 characters keep their slug, and longer ones drop question framing and filler while keeping years, thresholds, comparisons, negations and opponents. Reassigns the slug of every existing market, whatever its status: the 20 titles reviewed in #162 get their approved slugs (matched on the title's words, oldest market first), and the rest follow the new rule oldest first, numbered when taken. Market IDs, bets, notifications and visibility are unchanged; links that use an old slug stop working. Needs no backend or frontend deploy. |
| `20261206000000` | Adds the admin dashboard queue and activity aggregates used by #175. |
| `20261206000100` | Adds the overdue creator follow-up queue, admin proposal attribution and the proposal function. Deploy this migration before the backend and dashboard for #176. |
| `20261209000000` | Adds the service-only `admin_list_users` function and an index on the lowercased Andrew ID for the Manage User Roles directory (#161). Changes no data. Deploy it before the backend, whose `GET /api/admin/users` calls it. |
| `20261219000000` | Replaces `place_bet` so every refusal carries a machine-readable `pheme.reason=bet.*` detail (#223). SQLSTATE, messages, checks and balance changes are unchanged. Apply it before the backend that maps the reasons; the previous backend keeps working against it. Contract: [OBSERVABILITY.md](OBSERVABILITY.md#database-error-reasons). Changes no data. |
| `20261219000100` | Adds complete participant, tally and platform-statistics functions (`market_participants`, `market_tallies`, `admin_platform_stats`) and the `yes_no_pool` and `staked_pool` ranking fields on markets (#227). Changes no data, and the earlier backend keeps working. Deploy it before the backend, which calls all five, and the backend before the frontend, which reads the new vote tallies. |
| `20261220000000` | Adds `caller_vote_tallies`, which returns a market's vote totals and the calling user's own votes from one snapshot (#227). Changes no data, and the earlier backend keeps working. Deploy it before the backend, whose two vote tally routes call it. |
| `20261221010000` | Adds `profiles.avatar_revision` with a default of zero and grants writes to the service role (#228). Apply it before deploying the profile API, then deploy the updated editor. The migration leaves existing photos in place. A user with the old editor open may need to reload before saving a replacement. |
| `20261229000000` | Adds `trending_market_ids` and an index on bet creation time. Apply before deploying the backend that ranks Trending by recent participation. Existing data and older backend versions are unaffected. |

Deploy the backend with `GET /api/rewards/badges` before the leaderboard frontend that uses it. The catalog endpoint works with either set of tier names, so the badge rename migration can run independently.
