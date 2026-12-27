---
name: verify-pheme
description: Verify a Pheme change by choosing the smallest convincing check and, when users would see the difference, driving the real app (Next.js, FastAPI, local Supabase) in Playwright with the fixture accounts. Covers setup, a read-only doctor, disposable stacks, live versus mocked results, production-only checks, evidence, busy or missing Docker, and teardown. Use before opening a PR, when asked to prove UI, API or SQL behavior, or when a browser run will not start. Its UPKEEP.md keeps the feature map current; use it when scripts/skill_upkeep.py check fails on this skill, when its changes command lists a feature, after source moves such as the feature-folder migration, or for a full pass over every feature.
---

# Verify Pheme

Read this cold, mid-task. It tells you which check proves a change, how to
reach a usable signed-in session on disposable data, and what to report.
Local evidence supports a PR; the required CI checks still decide the merge.

Paths are from the repository root unless a step names `frontend/` or
`backend/`. Commands use POSIX shell syntax; PowerShell notes follow where
they differ.

## 1. Pick the smallest convincing check

Find the changed area in the [feature map](features/README.md). It names the
source, fixtures, fast checks and the browser folder for each area. Then
run the cheapest row below that would fail if the change were wrong, and
add the browser only when the claim is about what a user sees or does.

A feature file can go stale when its source moves or changes. Run
`python scripts/skill_upkeep.py changes --base origin/main` from the root; for
each file it lists, follow [UPKEEP.md](UPKEEP.md) in the same change.

| Change | Check | Where |
| --- | --- | --- |
| Docs, comments, Markdown only | `git diff --check`; open every changed link; confirm each claim against the source it describes | root |
| Backend route, permission or error code | `python -m ruff check .` and `python -m pytest tests/<file>.py`, with the root environment active (section 3); for a route change, the [AUTHZ_MATRIX.md](../../../docs/AUTHZ_MATRIX.md) section 7 row and its cell in `tests/_matrix_cells.py` | `backend/` |
| SQL, migration, RPC, RLS, ledger | `npm run test:db`, which runs `scripts/db/test_migrations.py` on the disposable `pheme-migrations` and deletes it after a pass ([MIGRATIONS.md](../../../docs/MIGRATIONS.md#reproducible-verification)) | root |
| Settlement guards, locks or retries; the lifecycle dispatcher | `python scripts/formal/check_settlement.py`, then the SQL harness above ([verify-settlement skill](../verify-settlement/SKILL.md)) | root |
| Frontend logic: query keys, formatting, proxy gates | `pnpm exec vitest run <file>`, `pnpm lint`, `pnpm exec tsc --noEmit` | `frontend/` |
| Something a user sees or does | Playwright folder from the feature map: `npm run test:e2e -- e2e/<folder>/` first, `npm run test:e2e:prod -- e2e/<folder>/` when rendering, hydration or `e2e/hygiene/` matters | root |
| Dev, environment or stack-claim scripts | their own tests in [CONTRIBUTING.md section 5](../../../CONTRIBUTING.md#5-local-checks) | root |

Page and control visibility follow [AUTHZ_MATRIX.md](../../../docs/AUTHZ_MATRIX.md)
sections 5 and 6; their browser tests are generated from those tables
(`frontend/e2e/page-gating/`, `frontend/e2e/controls/`). The existing
coverage of every browser folder is listed in
[frontend/e2e/README.md](../../../frontend/e2e/README.md). Read both before
writing a new test.

## 2. Live, mocked and production-only results

Say which kind of result you have; they prove different things.

- **Live.** Playwright drives Chromium against the real backend and the local
  Supabase stack (Auth, PostgREST, Storage, the Mailpit test inbox). A bet,
  claim or vote goes through the same API and SQL functions as in production.
- **Mocked in the browser.** A spec that calls `mockApi()` or `route.fulfill()`
  answers that request itself, so the result proves how the page handles a
  response, not that the backend produces it. Check with
  `grep -n "mockApi\|route.fulfill" <spec>`.
- **Mocked below the API.** Backend pytest uses an in-memory Supabase stub
  (`backend/tests/conftest.py`): it proves routing, validation, authorization
  and error envelopes, not SQL. Its `seed_bet` moves no balance. The Vitest
  proxy tests mock Supabase Auth.
- **SQL only.** The migration harness runs real PostgreSQL with no HTTP or UI.
- **Production-only.** The six session-token tests in
  `frontend/e2e/hygiene/no-leaks.spec.ts` skip on `next dev`. A skipped test
  is not a pass: report it as skipped. `pnpm e2e:prod` (and CI, through
  `E2E_REQUIRE_PRODUCTION=1`) rejects a dev server at startup, even when a filter excludes the hygiene
  tests.
- **Not covered locally.** Real Google OAuth (fixtures sign in with
  passwords), the hosted project and Sentry delivery.

## 3. Set up a checkout once

[LOCAL_DEVELOPMENT.md](../../../docs/LOCAL_DEVELOPMENT.md) is the contributor
guide to setup, Supabase projects and teardown; keep this skill consistent with
it. From the repository root, in any shell:

```sh
npm run setup
```

It installs the pinned Supabase CLI 2.84.5 with `npm ci` when needed, creates
the root `.venv` with Python 3.12 and installs `backend/requirements-dev.txt`,
runs `pnpm install --frozen-lockfile` in `frontend/` and installs Playwright's
Chromium. It is safe to rerun. The steps by hand are in
[LOCAL_DEVELOPMENT.md](../../../docs/LOCAL_DEVELOPMENT.md#set-up-by-hand).

The `npm run` commands find `.venv` themselves. The browser suite starts the
backend with it (or `E2E_PYTHON` when set), and the backend checks in this
skill and the feature map (`python -m pytest`, `python -m ruff`) must use it
too, activated with `. .venv/bin/activate` or, on PowerShell,
`.venv\Scripts\Activate.ps1`. Activation lasts only for its shell: in a
new terminal, or a tool that starts a fresh shell for each command, activate
again in the same command line, for example
`. .venv/bin/activate && cd backend && python -m pytest tests/test_contact.py`.
Check which interpreter answers before trusting a backend result:

```sh
python -c "import sys; print(sys.executable, sys.version.split()[0])"
```

It must print a path inside this checkout's `.venv` and `3.12.x`. Any other
path means `pytest` and `ruff` would come from a different installation.
Setup notes a different version; CI uses 3.12.

npm 12 runs the CLI's postinstall only because `package.json` approves
`supabase@2.84.5` in `allowScripts`; a CLI bump must update that entry. If
setup reports that the CLI is still missing, the download failed: run it
again. The browser suite needs no `.env` files: its managed servers receive
the stack's keys.

On Windows, keep the checkout path short (the main clone at about 50
characters works). Under a longer path, such as a worktree in `.worktrees/`,
the managed Next.js server fails with `Module not found: Can't resolve
'@sentry/nextjs'` and every page test times out. Report that as a blocked
browser check and run it from a short-path clone.

## 4. Doctor: is anything worth driving?

Read-only. Run it first, and again whenever a run behaves oddly.

```sh
npm run doctor          # missing prerequisites, by task
npm run docker:status   # settings, ports, projects, claims and what to do
```

`scripts/diagnostics.py` implements both. They exit 0 when nothing needs
action, 1 when `doctor` finds a blocked task or `docker:status` lists
`Needs action`, and 2 when the report is incomplete. Each problem comes with
its next step, as in this abridged `docker:status` output beside a SQL harness
run, with app files that expect port 45321:

```text
  pheme-migrations: SQL harness: reset by every run
    state: running, API on port 55321; ready
    migrations: match this checkout
    claim: active, held by the migration harness (pid 26380), this checkout
    next:  Wait for that run to finish, or contact its owner.

Needs action
  - The application settings expect the local API on port 45321, but nothing serves it. pheme-migrations is running on port 55321: that is the SQL harness, not an app database. Start the app database with npm run dev:local; leave pheme-migrations running unless you started it.
```

[LOCAL_DEVELOPMENT.md](../../../docs/LOCAL_DEVELOPMENT.md#check-your-environment)
describes each part of the report.

1. `docker:status` also exits 2 when Docker is unavailable: go to section 8.
2. Check the project name and API port together. Expect `pheme` or a
   `pheme-verify-<suffix>` project on `45321` and the migration harness
   (`pheme-migrations`) on `55321`. Other projects can occupy those ports.
   If migration history is unreadable, readiness is unknown and the command
   exits 2. Check Docker access and retry when PostgreSQL is ready.
3. Wait for an `active` or `pending` claim before acting on missing resources
   or migration differences. A claim `released cleanly` means its owner
   finished. An `UNCERTAIN` claim needs the recovery in section 8.
4. The managed servers use ports 3100 and 8100. If another process holds
   them, choose others (section 6); Playwright refuses an occupied port.

Never stop, restart or remove a project or container you did not start.

## 5. Launch a disposable stack

From the repository root, in any shell, with nothing else serving `45321`
(including the `pheme` development project):

```sh
npm run test:smoke -- --keep
```

`scripts/commands.py` implements the `npm run` commands. This one starts a
project of this checkout's own, `pheme-verify-<random>`, on the repository's
ports. The project is **ready** once it serves port 45321 with
every file in `supabase/migrations/` applied. The command takes the project's
ownership claim and checks both before any test runs. It then runs
`e2e/smoke/` under that claim, with `SUPABASE_PROJECT_ID` set for Playwright
alone, and prints the passed and skipped counts and the project's name. A
selection in which every test skipped exits 1 with `No test ran`, including
with a custom `--reporter`. The command adds
`frontend/e2e/support/result-counts.ts` to collect the counts. Missing
counts mean verification is inconclusive. A successful `--list` only
confirms discovery.

A **usable fixture session** is one where the smoke tests pass. Global setup
creates or repairs the `user`, `admin` and `super_admin` accounts. It checks
that the backend accepts a local session and allows the frontend's origin.
The five smoke tests use every fixture once.

`--keep` leaves the project running after a pass. Later `npm run test:*`
commands from this checkout reuse it and leave it running too. Without
`--keep`, a pass deletes the project the run started. A failure keeps it.
When the project stays, the run prints the command to remove it (section 9),
`python scripts/db/verify_stack.py stop --run-id <run>`.
The command refuses to start, changing
nothing, when Docker is unavailable or another project serves port 45321. It
also refuses when `.dev/verify-stack.json` is stale or came from another
checkout (section 9). It never prints the stack's keys.

### By hand

UI mode, a failure-signal worktree (section 7) and anything else run from
`frontend/` need the project selected in that shell. Start one this way, or
select the project the command above kept with the `name` lines alone. With
the root environment active:

```sh
unset SUPABASE_PROJECT_ID
python scripts/db/verify_stack.py start &&
  SUPABASE_PROJECT_ID="$(python scripts/db/verify_stack.py name)" &&
  export SUPABASE_PROJECT_ID &&
  npx --no-install supabase migration list --local
```

In PowerShell, from the repository root:

```powershell
python scripts/db/verify_stack.py start
if ($LASTEXITCODE -ne 0) { throw "Verification stack failed to start" }
$env:SUPABASE_PROJECT_ID = $null
$verificationProject = python scripts/db/verify_stack.py name
if ($LASTEXITCODE -ne 0) { throw "Could not confirm Docker ownership of the verification project" }
$env:SUPABASE_PROJECT_ID = $verificationProject
npx --no-install supabase migration list --local
```

`start` picks a new name, `pheme-verify-<random>` (or `--name
pheme-verify-<yours>`). It refuses a name that already has Docker containers
or volumes, or a reserved name. It records the name and a run ID in
`.dev/verify-stack.json`, creates a Docker volume labeled with that run ID, and
starts the project under the same ownership claim as the browser suite. Startup takes about a minute with cached images.

Set `SUPABASE_PROJECT_ID` from `verify_stack.py name` in every shell that runs
Supabase or Playwright commands. Stop if lookup fails. The suite reads keys
from `supabase status` and confirms the expected project and its run ID under
the Docker claim before allowing fixture writes. The project is ready when
every file in `supabase/migrations/` appears in both columns of the migration
list. Do not paste `supabase start` or `supabase status` output: it contains
the stack's keys.
From `frontend/`, `pnpm e2e e2e/smoke/` then proves a usable fixture session.

`npx --no-install supabase start` without the variable starts the `pheme`
project. On a new machine that is disposable too; on a machine where it holds
your own development data, the suite rewrites its three fixture accounts.

## 6. Drive the app

From the repository root:

```sh
npm run test:e2e -- e2e/<folder>/               # managed next dev + backend
npm run test:e2e -- e2e/<folder>/ -g "<title>"  # one test by title
npm run test:e2e:prod -- e2e/<folder>/          # production build, as CI; adds minutes
```

A feature file's `pnpm e2e e2e/<folder>/` from `frontend/` is the same run as
`npm run test:e2e -- e2e/<folder>/` from the root, and `pnpm e2e:prod` is
`test:e2e:prod`. Use the `pnpm` form only with `SUPABASE_PROJECT_ID` set as in
section 5's by-hand steps, as for UI mode: `pnpm e2e:ui e2e/<folder>/`.

- Set `E2E_FRONTEND_PORT=3210` and `E2E_API_URL=http://localhost:8210` in
  the environment when 3100 or 8100 is taken.
- A path filter matches the whole path. A filter equal to the checkout's
  folder name selects every test; prefix it, for example `e2e.betting`.
- Git Bash on Windows rewrites an argument that starts with `/` into a
  Windows path, so `-g "/profile/edit"` finds no tests. Prefix the command
  with `MSYS_NO_PATHCONV=1`.
- Prefer the managed servers. For servers you start yourself, set
  `PLAYWRIGHT_BASE_URL` and `E2E_API_URL` as
  [frontend/README.md](../../../frontend/README.md#running-e2e-tests)
  describes; they lose the server-side write guard. Give your own Next.js
  server a `NEXT_DIST_DIR` under the ignored `.next-e2e/`, since Tailwind
  scans unignored build output and the pages then answer 500. Give your own
  backend its settings through environment variables, as the managed one
  gets them, rather than by rewriting `backend/.env` (see
  [contact](features/contact.md) for the mail settings).
- The whole suite (several hundred tests, one at a time) takes more than half
  an hour. Run the folders the feature map names.

To prove a change no test covers yet, write a spec in the area's folder with
the fixtures from `frontend/e2e/fixtures.ts`.
`frontend/e2e/betting/place-bet.spec.ts` is the pattern: seed with
`seedMarket`, act through the page with roles and accessible names, assert
what the user sees, then confirm the stored result with `apiAs` or
`getBalance` and a reload. `seedMarket` and `setBalance` are setup writes;
never assert a balance change you made with them. Keep the spec only if it
answers the question in [CONTRIBUTING.md section 5](../../../CONTRIBUTING.md#5-local-checks),
what regression it catches that the existing suite would miss, and add it to
the e2e README index. Otherwise delete it after recording the evidence.

## 7. Evidence

A proof has four parts. Record each with the command and working directory.

1. **Test count.** The final Playwright line as printed, such as
   `6 passed (1.2m)`, with every `skipped`, `flaky` or `did not run` and the
   reason. Name the mode (`test:e2e` or `pnpm e2e` for `next dev`,
   `test:e2e:prod` or `pnpm e2e:prod` for a production build) and the
   project; the `npm run` commands print both.
2. **Visible result.** The user-facing assertion that passed: text, role or
   URL. Screenshots and video are kept only for failures; `--trace on`
   records every step of a passing run for you to inspect locally.
3. **Persisted or API result.** An `apiAs` response, a `getBalance` value or
   a reload that shows the stored state, not only the optimistic update.
4. **Failure signal.** Show that the check fails when the behavior is wrong.
   A test that cannot fail proves nothing. Do it in a disposable worktree,
   never in the checkout that holds your work (step-by-step below).

### Failure signal in a disposable worktree

A worktree starts from a commit. From the checkout whose committed change you
want to verify, create a unique sibling directory and enter the new worktree
only if Git created it successfully. Keep the original shell open for teardown.

```sh
failure_dir="$(mktemp -d ../pheme-failure-signal.XXXXXXXX)" &&
  git worktree add --detach "$failure_dir/checkout" HEAD &&
  failure_checkout="$(cd "$failure_dir/checkout" && pwd)"
```

PowerShell equivalent:

```powershell
$failureDir = New-Item -ItemType Directory -Path "../pheme-failure-signal-$([guid]::NewGuid())" -ErrorAction Stop
$failureCheckout = Join-Path $failureDir.FullName checkout
git worktree add --detach $failureCheckout HEAD
if ($LASTEXITCODE -ne 0) { throw "Could not create the failure-signal worktree" }
```

If creation failed, stop here. In a second shell, change into the exact
checkout path created above before making edits.

- **A fix:** check out `origin/main`'s version of each implementation file
  the change touched. `git checkout origin/main -- <implementation file>`
  refuses a path that `main` lacks and changes nothing; remove a file that is new in your change with
  `git rm <file>`. Never revert the test files: they are what must fail.
- **A new test of behavior that already worked:** plant a deliberate bug in
  the implementation instead, such as sending twice the stake.
- **Set up only what the check needs:** `npm ci`, and `pnpm install
  --frozen-lockfile` in `frontend/`. Reuse your checkout's interpreter
  instead of a second environment: set `E2E_PYTHON` to it for Playwright,
  and run it from the worktree's `backend/` for pytest. Keep
  `SUPABASE_PROJECT_ID` set to your verified project. To reuse that project,
  set `PHEME_VERIFY_STACK_CHECKOUT` in the failure-signal shell to the absolute
  path of the original checkout that owns it. The browser validates the
  original checkout's ownership record under the claim.
- **Run the same focused command** and record the failing assertion.
- **Remove the worktree** in the original shell, using the exact path
  returned by your successful creation step. Use
  `git worktree remove --force "$failure_checkout"` (PowerShell:
  `git worktree remove --force $failureCheckout`). If Git refuses, inspect
  `git worktree list` and the directory before retrying. Keep any unmatched
  directory for inspection.
- **Confirm your checkout is untouched.** Compare any existing edits as
  well as `git status`. A status listing alone cannot detect overwritten
  edits to an already-modified file.

Artifacts stay in `frontend/test-results/<port>-<run-id>/` and
`frontend/playwright-report/<port>-<run-id>/` after teardown; both are
ignored by Git. Open a report with
`pnpm exec playwright show-report playwright-report/<run-id>`.

Keep out of PRs, issues and chat: traces and HTML reports (they hold session
cookies and access tokens), storage state, `supabase status` output, `.env`
contents, and any real account's email, Andrew ID or UUID from development
data. Fixture names such as `test-user` are fine. Quote the summary lines
instead of attaching artifacts.

## 8. When something is unavailable or busy

Report each skipped check with the reason and the command that resumes it.

- **Docker unavailable.** No browser or SQL harness run is possible; the
  `npm run test:*` commands exit non-zero with `did not run`. Run pytest,
  Vitest, `pnpm lint`, `pnpm exec tsc --noEmit` and `pnpm build`, and report
  the browser and SQL checks as not run.
- **Port 45321 taken.** `npm run test:*` refuses, changing nothing, while
  another project serves the port, and names it with its last claim. Wait
  for its owner to stop it. Never stop a project you did not start.
- **Project busy.** Playwright and the harness claim the Docker project
  before writing; `npm run test:*` holds that claim until its teardown ends.
  A second run on the same project exits at once with
  `Supabase project '<project>' is in use by the browser suite (pid <n>,
  checkout <path>). Nothing was changed.`, naming `npm run test:<command>`
  instead when the holder is that command. Same-project runs are serialized:
  wait for the holder to finish (its `pheme-verification-<project>`
  container exits), then rerun. Do not remove a running holder. Another
  project can run only if it does not need the same API port.
- **Claim needs recovery.** When a run stops with a message naming an
  ownership container, writes may still be in flight. Follow
  [MIGRATIONS.md, Reproducible verification](../../../docs/MIGRATIONS.md#reproducible-verification)
  before removing that stopped container by ID.
- **Teardown timeout leftovers.** A test whose cleanup timed out can leave
  its market behind and break later list tests. Replace your disposable
  project (`verify_stack.py stop`, then `start`, sections 9 and 5) rather
  than editing rows.
- **App ports taken.** Use the port variables in section 6.
- **Stack behind the migrations.** Replace your disposable project the same
  way; a new project applies every migration on start.
- **Slow first run.** On `pnpm e2e`, the first test after the servers start
  can hit the 30-second timeout while `next dev` compiles its first pages.
  Rerun once before debugging a timeout.

## 9. Teardown

Playwright stops the servers it started. Stop only processes you started,
by their process ID, and check the ports are free afterwards.

A passing `npm run test:*` run deletes the project it started under the
claim it has held since before startup, so no other run can have used
the project in between, and exits non-zero if teardown does not finish. It
leaves a project in place after a failure, with `--keep`, or when the project
was there before the run. Remove it from the repository root with the command
the run printed:

```sh
python scripts/db/verify_stack.py stop --run-id <run>
```

Without `--run-id`, `stop` removes whichever project this checkout records
now.

It stops only the project recorded for this checkout in
`.dev/verify-stack.json`, whatever `SUPABASE_PROJECT_ID` says, and deletes
that project's containers and volumes under its ownership claim. It verifies
the run ID against the Docker ownership volume before deletion, then removes
the volume and record. It refuses, changing nothing, when no project is
recorded, when the record came from another checkout, or while another run
holds the project. Never pass a project name to `supabase stop
--no-backup` by hand.

If startup or teardown fails, follow the claim recovery procedure in section 8
before retrying `stop`. If the record is invalid or the marker is missing or
mismatched, confirm you are on the original Docker engine and inspect the
record and Docker resources. A stale record can be moved aside after confirming
that its original project is gone. Leave unfamiliar containers, volumes,
and ownership markers in place. Before manually cleaning a partial project,
establish who created its resources and that their work has finished.

`npm run test:db` deletes `pheme-migrations` after a pass unless it existed
before the run. After a failure, the harness prints the stop command only if
it had reset the project. Every other stop
also goes through the ownership wrapper. `npm run dev:stop` stops a `pheme`
that this checkout's `npm run dev:local` started and keeps its data. To stop a
`pheme` started by hand and keep its data:

```sh
python scripts/db/stack_lock.py run --project pheme -- node_modules/supabase/bin/supabase stop
```

Never reset a hosted database ([CONTRIBUTING.md section 4](../../../CONTRIBUTING.md#4-rules-enforced-in-review)).
Next.js rewrites `frontend/next-env.d.ts`, and `frontend/tsconfig.json` for a
build directory of your own. Use a disposable worktree for browser runs when
either file already has local edits. After running in a regular checkout,
review the diff and remove only confirmed generated changes. Evidence in `test-results/` and `playwright-report/` remains.

## 10. Report

```text
Verified (<mode>, project <name>, <cwd>):
- <command>: <summary line>. <visible result>; <persisted or API result>.
- Failure signal: <command with the change removed>: <failing assertion>.
Not verified:
- <check>: <reason>. Resume with <command>.
```
