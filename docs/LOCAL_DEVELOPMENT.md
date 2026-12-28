# Local development and verification

Start here. This guide takes a fresh clone to a checked change and says how to
stop whatever you started. Fast checks and browser tests need no hosted
account, Google OAuth, real SMTP or application environment files. For local
app servers on the hosted project, see
[HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md).

[Setup](#set-up-a-fresh-clone) · [Choose a check](#choose-a-check) ·
[Run the app](#manual-development) · [Troubleshooting](#troubleshooting) ·
[Stop and clean up](#stopping-and-cleanup)

The `npm run` commands below work the same in Windows PowerShell, macOS, Linux
and WSL. Run them from the repository root; they need no activated
environment or exported variables.

## Choose a check

| You changed, or want to | Docker | Supabase project | What to run |
| --- | --- | --- | --- |
| Docs or Markdown only | No | none | `git diff --check`, then open each changed link |
| Backend code | No | none | [Ruff and pytest](#fast-checks) |
| Frontend code | No | none | [Biome, server-only markers, TypeScript, Vitest](#fast-checks) |
| Frontend build or server/client imports | No | none | [Production build](#fast-checks) |
| What a user sees or does | Yes | disposable `pheme-verify-*` | `npm run test:smoke`, then `npm run test:e2e -- e2e/<folder>/` ([live browser tests](#live-browser-tests)) |
| SQL, migrations, RPCs, RLS or the ledger | Yes | `pheme-migrations` | `npm run test:db` ([SQL verification](#sql-verification)) |
| Stack claim scripts or browser stack ownership | Yes | throwaway names | [Docker ownership tests](#docker-ownership-tests) |
| Click through the app yourself | Yes | `pheme` | `npm run dev:local` ([manual development](#manual-development)) |

[CONTRIBUTING.md section 5](../CONTRIBUTING.md#additional-checks-by-changed-file) lists the extra
tests for settlement, environment, dev-server and skill scripts.

Next.js, FastAPI, Playwright's Chromium, pytest and Vitest run on your machine.
Docker runs Supabase (PostgreSQL, Auth, PostgREST, Storage and the Mailpit test
inbox) and short-lived ownership containers. There are no application
containers.

## Set up a fresh clone

Install:

- Git.
- Node.js 20.19 or newer in the 20.x line, as in CI, and pnpm 9 (`npm install --global pnpm@9`).
- Python 3.12, as in CI.
- For Docker rows only, Docker Desktop with Linux containers, or Docker Engine.
  In WSL, turn on Docker Desktop's integration for your distribution.

Setup installs the pinned Supabase CLI, 2.84.5, so don't install another. On
Windows, keep the checkout path short (about 50 characters at most). Under a
long path, the Next.js server can fail with
`Can't resolve '@sentry/nextjs'`. Use separate clones for Windows and WSL:
their `.venv` and `node_modules` differ, and setup refuses a `.venv` made on
the other platform. To contribute from a fork, clone it as
[CONTRIBUTING.md section 1](../CONTRIBUTING.md#1-workflow) describes.

```sh
git clone https://github.com/tedgershon/Pheme.git
cd Pheme
npm run setup
```

Setup runs `npm ci` when the pinned CLI is missing or a different version. It
creates the root `.venv` with Python 3.12 (`py -3.12`, `python3.12` or
`uv python find 3.12`), or with the newest Python 3.12+ it finds, and installs
`backend/requirements-dev.txt` into it. Then it runs `pnpm install
--frozen-lockfile` in `frontend/` and installs Playwright's Chromium. It ends
by saying whether Docker is available; only the Docker rows above need it.
Run it again after pulling changes. It reuses what is already installed. On
Linux, if Chromium reports missing libraries, run
`pnpm exec playwright install --with-deps chromium` from `frontend/`.

### Set up by hand

The same steps, for when setup cannot run or you want to control each one.

PowerShell:

```powershell
git clone https://github.com/tedgershon/Pheme.git
cd Pheme
npm ci
npx --no-install supabase --version    # 2.84.5
python --version                       # 3.12.x
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements-dev.txt
cd frontend
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
cd ..
```

macOS, Linux and WSL (in Git Bash, activate with `. .venv/Scripts/activate`):

```sh
git clone https://github.com/tedgershon/Pheme.git
cd Pheme
npm ci
npx --no-install supabase --version    # 2.84.5
python3 --version                      # 3.12.x
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements-dev.txt
cd frontend
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
cd ..
```

If your default interpreter is not 3.12, create the environment with
`py -3.12 -m venv .venv` (Windows), `python3.12 -m venv .venv`, or
`uv venv --python 3.12 --seed .venv`. On Linux, if Chromium reports missing
libraries, run `pnpm exec playwright install --with-deps chromium`. If the
Supabase CLI is missing after `npm ci`, its download failed; run `npm ci`
again.

This root `.venv` is the only Python environment: the backend checks, the
browser tests and the `npm run` commands all use it. The `npm run` commands
find it themselves. To run `python` directly, activate it, once in each new
terminal. If PowerShell blocks the activation script, run
`Set-ExecutionPolicy -Scope Process RemoteSigned` first.

## Check your environment

Both commands are read-only. They never pull, install, start, stop, claim,
write or reset anything.

```sh
npm run doctor          # prerequisites, listed by the task that needs them
npm run docker:status   # app settings, ports, local Supabase projects and claims
```

Both work before `npm run setup`, given Node.js and a Python 3.12 or newer.

| Exit | `doctor` | `docker:status` |
| --- | --- | --- |
| 0 | Every task has what it needs | Nothing needs action |
| 1 | A task is blocked; the others still work | See `Needs action` at the end |
| 2 | Not run: wrong usage or no Python | Incomplete, usually because Docker is unavailable |

### npm run doctor

Use `npm run doctor` to check prerequisites by task. A stopped Docker engine
blocks SQL, browser and manual development tasks. You can still run the
[fast checks](#fast-checks). See [example output](#docker-is-unavailable).

The frontend checks need Node.js 20.19+ in the 20.x line, 22.12+ in the 22.x
line or 24+ for Vite and Vitest. Browser tests and manual development need
Node.js 20.9+ for Next.js.

`doctor` reads the Supabase CLI's installed version without running it,
because the CLI checks for updates and writes `supabase/.temp/cli-latest`.

### npm run docker:status

Use `npm run docker:status` to compare the app environment files with the
projects actually running. Check the ports, owner and claim before stopping
anything. See [example output](#only-the-sql-harness-is-running).

For Pheme projects, `ready` requires the expected API port on the gateway,
running database, gateway, Auth, REST, Storage and Mailpit containers, no reported
service failures and matching migrations. If the migration history cannot be
read, readiness is unknown and the command exits 2. During startup or
teardown, wait for the claim to finish before diagnosing missing resources.

Each project is listed as development (`pheme`), browser verification
(`pheme-verify-*`), SQL harness (`pheme-migrations`, or `pheme-issue36`, its
old name) or not one of this repository's names. `owner` says only what this
checkout can confirm; anything else is `unknown`. A claim is `active` (wait for
it or ask its holder), `released cleanly` (exit 42, nothing to do), `pending`
or `UNCERTAIN` (follow
[claim recovery](MIGRATIONS.md#interrupted-runs-and-recovery) first). The reports
show no keys, passwords, mail addresses or SMTP hosts, and shorten home
folders to `~`. They can name a hosted project reference and other projects on
your machine, so read a report before pasting it.

## Fast checks

These need no Docker. From the repository root, with `.venv` active:

```sh
cd backend
python -m ruff check .
python -m pytest
cd ../frontend
pnpm lint
pnpm check:server-only
pnpm exec tsc --noEmit
pnpm test
cd ..
```

While working, run one file, such as
`python -m pytest tests/test_contact.py` from `backend/`. When a change affects
what Next.js builds or what runs only on the server, also run from `frontend/`:

```sh
pnpm build
pnpm check:server-boundary
```

`pnpm build`, `pnpm dev` and the browser tests can rewrite
`frontend/next-env.d.ts`; don't commit that change.

If Docker is unavailable (`docker info` fails), these checks still run. The
Docker commands then exit non-zero with `did not run` and change nothing.
Report the browser and SQL checks as not run.

## Supabase projects

| Project | Started by | API port | Data | For |
| --- | --- | --- | --- | --- |
| `pheme-verify-<suffix>` | `npm run test:*` or `verify_stack.py start` | 45321 | Deleted by its stop | Browser tests (use this by default) |
| `pheme` | `npm run dev:local` or `supabase start` | 45321 | Kept across stops | Manual development |
| `pheme-migrations` | `npm run test:db` or `test_migrations.py` | 55321 | Reset by every harness run | SQL verification |

`pheme` and a `pheme-verify-*` project use the same ports, so only one can run
at a time. A `pheme-verify-*` project belongs to the checkout that started it.
The browser suite rewrites its three fixture accounts in whichever project it
runs against, so keep it off data you care about.

The Supabase CLI and the browser suite pick a project from
`SUPABASE_PROJECT_ID`. When it is unset, they mean `pheme`. The `npm run`
commands set it for the processes they start and leave your shell alone.

The [CI workflow](../.github/workflows/ci.yml) pulls Supabase images from
`ghcr.io` for the database and browser jobs because Public ECR has rejected
pulls from GitHub-hosted runners with `Data limit exceeded`.

## Live browser tests

From the repository root:

```sh
npm run test:smoke
```

It checks that Docker is up and that nothing else serves port 45321, then
starts this checkout's own `pheme-verify-<suffix>` project. Once the project
serves the API port with every migration in `supabase/migrations/`, it runs
`e2e/smoke/`. The run creates the fixture `user`, `admin` and `super_admin`
accounts and starts the backend on port 8100 and `next dev` on port 3100 with
the project's keys. It stops both servers when it finishes and ends with
`5 passed`. After a pass it deletes the project and its data. The first start
downloads the Supabase images. A first test that times out while `next dev`
compiles usually passes on a rerun.

### Run the affected browser tests

Then run the folders that cover your change. Arguments after `--` go to
Playwright:

```sh
npm run test:e2e -- e2e/betting/
npm run test:e2e -- e2e/betting/ -g "a YES bet"
npm run test:e2e:prod -- e2e/hygiene/
npm run test:e2e                      # the whole suite, more than 20 minutes
```

`test:e2e` uses `next dev`. Run `test:e2e:prod`, which builds first, when a
change affects rendering or hydration, or anything under `e2e/hygiene/`: its
session-token tests are skipped on `next dev`, and a skip is not a pass. CI
always tests a production build. The test fixtures are described in
[frontend/README.md](../frontend/README.md#running-e2e-tests).

### Browser results and cleanup

The run holds one ownership claim from before project creation (or the
readiness check for a reused project) through Playwright and teardown.
A second run reports the project as busy. Wait for the holder to finish
and retry.

- **After a pass**, the project this run started is deleted.
- **After a failure or Ctrl+C**, the project stays for inspection. The run
  prints its name and the command that removes it,
  `python scripts/db/verify_stack.py stop --run-id <run>`. That command
  refuses, changing nothing, once this checkout records another project.
  Reports stay in `frontend/playwright-report/` and `frontend/test-results/`.
- **With `--keep`** (`npm run test:smoke -- --keep`), a passing project
  stays too. Later runs from this checkout reuse a project that is already
  there and leave it running, which saves a minute per run. Remove it with
  the same stop command when you are done.

A run passes only if at least one test passed and none failed. When every
selected test skips, such as the session-token tests on `next dev`, the run
says `No test ran` and exits 1. It cleans up as it would after a pass.
The command collects counts independently of your `--reporter` choice.
If counts are missing, verification is inconclusive and the command exits 1,
keeping the project for inspection. Use `--list` to preview a selection.
Successful discovery exits 0 without reporting a test pass or skip.

The exit status is Playwright's when tests fail. It is also non-zero when
Docker is unavailable, port 45321 is taken, the project is behind the
migrations, or teardown did not finish. In each case the run says what it
kept. These commands read keys only from the local stack, never edit
`backend/.env` or `frontend/.env.local`, and refuse to run with `CI` or
`PLAYWRIGHT_BASE_URL` set, since Playwright would then start no servers. For
the same reason they ignore `E2E_SUPABASE_*` and `PHEME_VERIFY_STACK_CHECKOUT`
from your shell.

### Step by step

The commands above wrap these steps. Use them to drive a project from another
worktree, as the
[failure signal](../.agents/skills/verify-pheme/SKILL.md#7-evidence) does, or
to recover by hand.

Check that nothing serves port 45321. This must print nothing:

```sh
docker ps --filter publish=45321 --format '{{.Names}}'
```

If it prints a name, see [Busy ports and projects](#busy-ports-and-projects).
Starting anyway fails and leaves a stopped claim and a record behind. Follow
[claim recovery](MIGRATIONS.md#interrupted-runs-and-recovery) to remove the claim,
then run `python scripts/db/verify_stack.py stop`.

Then start this checkout's own project and run the signed-in smoke tests, from
the repository root with `.venv` active.

PowerShell:

```powershell
python scripts/db/verify_stack.py start
if ($LASTEXITCODE -ne 0) { throw "The verification stack did not start" }
$project = python scripts/db/verify_stack.py name
if ($LASTEXITCODE -ne 0) { throw "Could not confirm this checkout's project" }
$env:SUPABASE_PROJECT_ID = $project
cd frontend
pnpm e2e e2e/smoke/
cd ..
```

macOS, Linux and WSL:

```sh
python scripts/db/verify_stack.py start &&
  project="$(python scripts/db/verify_stack.py name)" &&
  export SUPABASE_PROJECT_ID="$project" &&
  (cd frontend && pnpm e2e e2e/smoke/)
```

`test:e2e` and `test:e2e:prod` run the same Playwright configuration as
`pnpm e2e` and `pnpm e2e:prod`. Other commands are in
[frontend/README.md](../frontend/README.md#running-e2e-tests).

When you are done, delete the project and its data:

```sh
python scripts/db/verify_stack.py stop
```

Then clear the variable with `$env:SUPABASE_PROJECT_ID = $null` or
`unset SUPABASE_PROJECT_ID`.

### In a new shell

Activate `.venv` and select the project again from the repository root. Without
this, the browser suite reports that it could not read the local Supabase status
even though your project is running.

PowerShell:

```powershell
.\.venv\Scripts\Activate.ps1
$project = python scripts/db/verify_stack.py name
if ($LASTEXITCODE -ne 0) { throw "Could not confirm this checkout's project" }
$env:SUPABASE_PROJECT_ID = $project
```

macOS, Linux and WSL:

```sh
. .venv/bin/activate
project="$(python scripts/db/verify_stack.py name)" &&
  export SUPABASE_PROJECT_ID="$project"
```

## SQL verification

The harness starts `pheme-migrations` on its own ports and resets only that
project, so it can run beside the others. From the repository root:

```sh
npm run test:db
```

It prints each SQL test as it passes, then the file counts. After a pass it
deletes the project before giving up its claim, so no other run can take the
project in between. If `pheme-migrations` already existed when the run claimed
it, it stays running, because another checkout may use it between runs. With
`--keep` it stays as well. After a failure it stays for inspection and the
command exits non-zero. The harness prints the delete command only once it
has completed the first reset. If staging or reset fails, check who owns
the project before retrying. Only delete a project you started, and first
confirm nobody else has reused it. [MIGRATIONS.md](MIGRATIONS.md#reproducible-verification) covers what
the harness checks and how to recover its claim.

By hand, with `.venv` active, the same run is
`python scripts/db/test_migrations.py --cleanup`. Without `--cleanup` the
project always stays; after a successful run, delete it with:

```sh
python scripts/db/stack_lock.py run --project pheme-migrations -- node_modules/supabase/bin/supabase stop --workdir .migration-test --no-backup
```

## Docker ownership tests

Run these only for changes to the stack claim scripts in `scripts/db/`, or to
`frontend/e2e/support/` and `frontend/playwright.config.mts`. They create and
remove their own throwaway containers. From the repository root:

```sh
python scripts/db/test_stack_lock.py
```

From `frontend/`, in PowerShell:

```powershell
$env:PHEME_TEST_BROWSER_OWNERSHIP = '1'
pnpm exec vitest run src/__tests__/stack-lock.browser.test.ts
$env:PHEME_TEST_BROWSER_OWNERSHIP = $null
```

On macOS, Linux and WSL:

```sh
PHEME_TEST_BROWSER_OWNERSHIP=1 pnpm exec vitest run src/__tests__/stack-lock.browser.test.ts
```

## Troubleshooting

| Symptom | Check | Next step |
| --- | --- | --- |
| SQL or browser checks are blocked | `npm run doctor` | [Check Docker](#docker-is-unavailable) and run available [fast checks](#fast-checks). |
| The app expects port 45321 but only 55321 is running | `npm run docker:status` | [Start the app database](#only-the-sql-harness-is-running). Never use the SQL harness as the app database. |
| A port or project is busy | `npm run docker:status` | [Identify the owner](#busy-ports-and-projects). Wait for another checkout's run to finish. |
| A claim is `UNCERTAIN` | Check the holder and outstanding writes | Follow [interrupted-run recovery](MIGRATIONS.md#interrupted-runs-and-recovery) before retrying. |
| Playwright says `No test ran` | Preview the selection with `--list` | Check filters and [production build requirements](#run-the-affected-browser-tests). |
| Next.js cannot resolve `@sentry/nextjs` on Windows | Check the checkout path length | Use a [short checkout path](#set-up-a-fresh-clone). |

### Docker is unavailable

A stopped Docker engine blocks only the SQL, browser and manual development
tasks. Abridged `doctor` output from a checkout in that state:

```text
Prerequisites
  ok       .venv: Python 3.12.16
  ok       Node.js: v20.19.0
  MISSING  Docker: the Docker engine is not answering
           Start Docker Desktop or Docker Engine; in WSL, turn on Docker Desktop's integration.

Tasks (documentation checks need only Git)
  ready    Backend checks (Ruff, pytest)
  ready    Frontend checks (Biome, TypeScript, Vitest, build)
  blocked  SQL verification (npm run test:db): needs Docker
```

### Only the SQL harness is running

`docker:status` keeps what the environment files select apart from what is
running. In this abridged example the apps expect port 45321, but only the SQL
harness is up, on 55321:

```text
Application settings (what the files select, not what is running)
  Database target
    backend (backend/.env): local Docker stack (port 45321)
    frontend (frontend/.env.local): local Docker stack (port 45321)

Ports
  45321  local API: apps and browser tests  free
  55321  local API: SQL harness             served by Docker project pheme-migrations

Supabase projects in Docker

  pheme-migrations: SQL harness: reset by every run
    state: running, API on port 55321; ready
    migrations: match this checkout
    claim: none
    owner: unknown; this checkout has no record of starting it
    next:  If you started it and no other run has reused it: python scripts/db/stack_lock.py run ...

Needs action
  - The application settings expect the local API on port 45321, but nothing serves it. pheme-migrations is running on port 55321: that is the SQL harness, not an app database. Start the app database with npm run dev:local; leave pheme-migrations running unless you started it.
```

The fix is `npm run dev:local`. Don't point the apps at 55321: every harness
run resets that database.

## Busy ports and projects

The `npm run` commands refuse a busy port and name the project serving it with
its last claim. They never stop it. `npm run docker:status` shows who holds
each project and port. By hand, these do so without printing any keys:

```sh
docker ps --filter name=supabase_kong_ --format '{{.Names}}\t{{.Ports}}'
docker ps -a --filter name=pheme-verification- --format '{{.Names}}\t{{.Status}}\t{{.Label `org.pheme.verification.owner`}}'
```

The first lists running projects and their API ports. The second lists
ownership claims with the purpose, process ID and checkout of each holder:

| Claim status | Meaning |
| --- | --- |
| `Up ...` | That run is using the project. Wait for it. |
| `Exited (42)` | It finished cleanly. The next run replaces the claim. |
| Anything else | Follow [claim recovery](MIGRATIONS.md#interrupted-runs-and-recovery). |

`python scripts/db/verify_stack.py name` prints the project this checkout owns.
A `pheme-verify-*` project that it does not print belongs to another checkout.
Wait for its owner to stop it, or ask them to.

For the app ports, find the process before deciding anything.

PowerShell:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3100,8100 -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess }
```

macOS, Linux and WSL:

```sh
lsof -nP -iTCP:3100 -iTCP:8100 -sTCP:LISTEN
```

On Linux and WSL, `ss -ltnp` can show a listener that `lsof` misses.

Leave another process alone and run the browser tests on other ports by setting
`E2E_FRONTEND_PORT=3210` and `E2E_API_URL=http://localhost:8210`.

## Stopping and cleanup

| Started with | Stop with | Kept | Deleted |
| --- | --- | --- | --- |
| `npm run test:smoke`, `test:e2e` or `test:e2e:prod` | itself after a pass; after a failure or with `--keep`, the `python scripts/db/verify_stack.py stop --run-id <run>` it printed | Test reports | That project's containers, volumes and record |
| `verify_stack.py start` | `python scripts/db/verify_stack.py stop` | Test reports | That project's containers, volumes and record |
| `npm run test:db` | itself after a pass; otherwise the [SQL verification](#sql-verification) stop command | The generated `.migration-test/` config | That project's containers and volumes |
| `test_migrations.py` | the [SQL verification](#sql-verification) stop command | The generated `.migration-test/` config | That project's containers and volumes |
| `npm run dev:local` | Ctrl+C for the servers, then `npm run dev:stop` | Database and storage | Containers |
| `supabase start` (`pheme`) | `python scripts/db/stack_lock.py run --project pheme -- node_modules/supabase/bin/supabase stop` | Database and storage | Containers |
| `pnpm e2e` | stops its own servers; the Supabase project keeps running | Reports in `frontend/test-results/` and `frontend/playwright-report/` | nothing |
| Servers in your terminals | Ctrl+C | | |
| `npm run dev` | `npm run dev:stop` | Logs in `.dev/` | Process records |

After a failed run, leave its project running until you have looked at it, then
stop it with the command the run printed. `pnpm exec playwright show-report
playwright-report/<run-id>` opens a report from `frontend/`. Reports and traces
hold session tokens, so don't attach them to issues or pull requests.

- Stop only what you started. Don't stop, remove or reset another checkout's
  project.
- Don't use `supabase stop --all`, `docker system prune` or
  `docker volume prune`: they reach projects other than yours.
- Never reset a hosted database.
- Startup never needs a reset. To rebuild a local database on purpose, see
  [MIGRATIONS.md](MIGRATIONS.md#fresh-local-bootstrap).

## Manual development

This runs the app against the persistent `pheme` project. Guest browsing works
without further setup; signing in needs [Google OAuth](#google-sign-in). To use
a hosted database instead, follow
[HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md).

From the repository root:

```sh
npm run dev:local
```

It refuses to start, changing nothing, while another process holds port 8000
or 3000 on `127.0.0.1` or `::1`, or another project, such as a
`pheme-verify-*` one, serves port 45321. Otherwise it uses `pheme`. A running
`pheme` is used as it is. If none is running, it takes the project's ownership
claim, checks again, and starts one, recording that this checkout started it.
It refuses a `pheme` whose database runs while nothing serves port 45321:
`supabase start` would not repair it. A new database gets every migration. If
an existing one lacks some, the command says so. Then it points `backend/.env`
and `frontend/.env.local` at the stack, as
[the environment helper](#environment-files-and-application-servers) does,
and runs the backend on port 8000 and `next dev` on port 3000 in this terminal.
The servers ignore `SUPABASE_URL`, `SUPABASE_KEY`,
`SUPABASE_SERVICE_ROLE_KEY` and the `NEXT_PUBLIC_` Supabase and API settings
from your shell. The command passes the local Supabase URL and anon key
directly to Next.js, so even `.env.development.local` cannot redirect the
frontend. The `CONTACT_` mail settings still apply.
Open `http://localhost:3000` once it prints `Ready`. Ctrl+C stops both
servers; `pheme` keeps running with its data. To use other ports, set
`PHEME_DEV_BACKEND_PORT` and `PHEME_DEV_FRONTEND_PORT`; the command passes the
matching API URL and CORS origin to the servers.

```sh
npm run dev:stop
```

This stops the servers that `npm run dev` started (macOS, Linux and WSL). It
also stops `pheme`, keeping its database and storage, if this checkout's
`dev:local` started it and that container is still the one running. A `pheme`
that someone else started, or that was restarted since, is left running. A
record written from another path to the same folder, such as WSL for a
Windows checkout, is refused; stop it from there.

### By hand

Check that port 45321 is free, as for [browser tests](#live-browser-tests).
Then, from the repository root with `.venv` active, in PowerShell:

```powershell
$env:SUPABASE_PROJECT_ID = $null
npx --no-install supabase start
python scripts/configure_local_env.py
```

macOS, Linux and WSL:

```sh
unset SUPABASE_PROJECT_ID
npx --no-install supabase start
python scripts/configure_local_env.py
```

`supabase start` prints the stack's keys, so don't paste its output anywhere. A
new database gets every migration and has no users, markets or privileged
accounts. An existing one can be behind the repository;
`npx --no-install supabase migration up --local` applies what is pending and
keeps the data.

Studio is at `http://127.0.0.1:45323`, the API at `http://127.0.0.1:45321` and
the test inbox at `http://127.0.0.1:45324`. Ports 45320–45329 avoid a range
that Windows can reserve.

### Environment files and application servers

The environment helper preserves unrelated settings and writes local keys to
ignored `backend/.env` and `frontend/.env.local`. It never prints credentials.
The frontend receives only the anon key. Run it again after recreating the stack.
Earlier versions also wrote `supabase_jwt_secret`. The backend checks sessions
with Supabase Auth and ignores that setting, and either helper deletes it.
Running this helper switches both applications back to Docker. Use
`scripts/configure_hosted_env.py --project-ref PROJECT_REF` for the hosted target.

In one terminal, with `.venv` active:

```sh
cd backend
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

In a second terminal:

```sh
cd frontend
pnpm dev --hostname localhost --port 3000
```

Use `http://localhost:3000` consistently for browser testing. Backend CORS
defaults to that origin. Stop both servers with Ctrl+C, then stop Supabase from
the repository root. This keeps your local data:

```sh
python scripts/db/stack_lock.py run --project pheme -- node_modules/supabase/bin/supabase stop
```

#### Database target and contact mail

The database target and contact-form delivery are separate choices, and both
helpers accept `--mail` to state the second one:

| Option | Contact delivery |
| --- | --- |
| `--mail auto` (default) | Keeps the `contact_*` settings already in `backend/.env`, so your own SMTP settings survive local → hosted → local. The local helper fills in the Mailpit test mailbox only while no `contact_smtp_host` is set (a fresh checkout or CI); the hosted helper leaves an unset host unset, and `/contact` answers 503. |
| `--mail mailpit` | Points delivery at the local test mailbox for either database target, such as local servers on a hosted database. It replaces the existing `contact_*` values, so keep your own SMTP password somewhere else first; to go back, enter your settings in `backend/.env` again. It needs the local stack running for the inbox. |

The test inbox accepts SMTP on port 45325. A request from `/contact` pointed at
it appears there, addressed to `contact-inbox@example.test`, instead of
reaching a real mailbox
([HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md#contact-form-delivery)).

Only the `contact_*` keys of `backend/.env` are involved; the frontend never
receives them. Playwright's managed servers set the test mailbox in their own
environment, whatever `backend/.env` holds. A backend you start yourself uses
`backend/.env`, and an exported `CONTACT_*` variable overrides it.

To see the effective database and mail mode without displaying credentials:

```sh
python scripts/env_status.py
```

It names the target of each file (local stack or hosted project reference),
whether the two agree, and the mail mode (Mailpit, custom SMTP with its port,
security and whether a password is set, or not configured). It prints no keys,
passwords, addresses or SMTP hosts, and it exits non-zero when the files are
missing or disagree. It also lists the names of any `CONTACT_*`, `SUPABASE_URL`, `SUPABASE_KEY`
or `SUPABASE_SERVICE_ROLE_KEY` variables set in the shell that would override
the file.

A switch validates and stages both files before replacing either, and refuses
a pair the backend could not load, such as a non-numeric `contact_smtp_port`.
If a write fails, the first file is put back and the error says so. If even that fails,
the error names `backend/.env.prev` or `frontend/.env.local.prev`: move that
file back over its original, then run the helper again. The helpers refuse to
run while one of those files exists, so a saved copy is never overwritten.
`python scripts/test_configure_env.py` covers these paths with temporary
checkouts and fake CLI output.

#### One command for both servers (macOS, Linux, WSL)

With the root `.venv` set up and the environment files written, run from the
repository root:

```sh
npm run dev        # backend on 8000, frontend on 3000
npm run dev:stop
```

Unlike `npm run dev:local`, this starts no Supabase project and runs the
servers in the background. `npm run dev:stop` stops both kinds: these servers,
and a `pheme` that this checkout's `dev:local` started.

`npm run dev` returns once the backend answers `GET /` with `pheme-api` and the
frontend answers `GET /sign-in`. It waits up to 90 seconds
(`PHEME_DEV_READY_TIMEOUT`) and then names the service that did not answer and
shows the end of its log in `.dev/`. If either server fails to start, the ones
already started are stopped again.

The scripts manage only what this checkout started. Each service is recorded in
`.dev/<service>.state` with its checkout, process group and start time, and
`npm run dev:stop` signals a recorded group only while the start time still
matches, so a reused process ID is never touched. Running `npm run dev` again
replaces this checkout's own servers. Anything else is left alone:

- If another process listens on a port, or another `next dev` holds
  `frontend/.next/dev/lock`, `npm run dev` fails and names the holder. Stop that
  process yourself, or set `PHEME_DEV_BACKEND_PORT` and `PHEME_DEV_FRONTEND_PORT`
  (the frontend still calls the API at `NEXT_PUBLIC_API_URL`, so change that too).
- The lock file is never deleted; Next releases it when its server exits.
- `.dev/*.pid` files from an older version of these scripts are not trusted.
  Stop any servers they describe by hand and delete the files.

`bash scripts/test-dev-scripts.sh` checks these rules against dummy listeners in
a temporary checkout. It needs no real backend, frontend or Supabase stack.

## Google sign-in

Optional. Nothing above needs it.

Create a Google Cloud OAuth **Web application** client. Configure its consent
screen for external users; if in testing mode, add each intended test account.
Use scopes `openid`, `email` and `profile`.

- Authorized JavaScript origin: `http://localhost:3000`
- Authorized redirect URI: `http://127.0.0.1:45321/auth/v1/callback`
- Supabase site URL: `http://localhost:3000`
- Supabase additional redirect: `http://localhost:3000/sign-in/callback`

The Google callback and the application's callback are different URLs.
See [Supabase's Google setup guide](https://supabase.com/docs/guides/auth/social-login/auth-google).

Copy `.env.example` at the repository root to `.env` if it does not already
exist. Fill `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and
`SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in that ignored file. Set
`enabled = true` under `[auth.external.google]` in `supabase/config.toml`,
then stop/start Supabase without resetting the database. Keep credentials out
of Git and chat. The committed configuration leaves Google disabled so the
base stack and CI can run without an OAuth client.

Visit `/sign-in` and sign in with the intended Andrew account. Verify the callback
returns to the app, refreshing retains the session, the account has one profile,
and its initial balance and ledger grant are both 1,000 Tartan Coins. Database
and browser tests sign in with passwords, so they do not prove that OAuth
credentials work.

## Operator signup exception and initial super-admin

Optional. Ordinary signup requires `@andrew.cmu.edu`. An operator can approve
one exact external email before it signs in. This does not create a user or
assign a role:

```powershell
Get-Content scripts/db/allow_signup_email.sql -Raw |
  docker exec -i supabase_db_pheme psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -v email=operator@example.com
```

Sign in through Google with that approved email. Verify `auth.users.email` and
`email_confirmed_at` in Studio, then obtain the UUID. Only after verifying the
intended account, run:

```powershell
Get-Content scripts/db/bootstrap_super_admin.sql -Raw |
  docker exec -i supabase_db_pheme psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -v user_id=CONFIRMED_USER_UUID
```

In a POSIX shell, replace `Get-Content <file> -Raw |` with a `< <file>`
redirect at the end of the `docker exec` command.

The script requires a confirmed CMU or operator-approved identity with a
profile, refuses to replace a different super-admin, and is safe to repeat for
the same account. Sign out/in or refresh the profile after promotion. Verify
the admin page and user management are accessible. Test the ordinary Andrew
account separately; it must retain the `user` role.
