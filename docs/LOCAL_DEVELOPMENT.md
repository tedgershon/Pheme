# Local development and verification

Start here. This guide takes a fresh clone to a checked change and says how to
stop whatever you started. Fast checks and browser tests need no hosted
account, Google OAuth, real SMTP or application environment files. For local
app servers on the hosted project, see
[HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md).

## Choose a check

| You changed, or want to | Docker | Supabase project | What to run |
| --- | --- | --- | --- |
| Docs or Markdown only | No | none | `git diff --check`, then open each changed link |
| Backend code | No | none | [Ruff and pytest](#fast-checks) |
| Frontend code | No | none | [Biome, server-only markers, TypeScript, Vitest](#fast-checks) |
| Frontend build or server/client imports | No | none | [Production build](#fast-checks) |
| What a user sees or does | Yes | disposable `pheme-verify-*` | [Live browser tests](#live-browser-tests) |
| SQL, migrations, RPCs, RLS or the ledger | Yes | `pheme-migrations` | [SQL verification](#sql-verification) |
| Stack claim scripts or browser stack ownership | Yes | throwaway names | [Docker ownership tests](#docker-ownership-tests) |
| Click through the app yourself | Yes | `pheme` | [Manual development](#manual-development) |

[CONTRIBUTING.md section 5](../CONTRIBUTING.md#5-local-checks) lists the extra
tests for settlement, environment, dev-server and skill scripts.

Next.js, FastAPI, Playwright's Chromium, pytest and Vitest run on your machine.
Docker runs Supabase (PostgreSQL, Auth, PostgREST, Storage and the Mailpit test
inbox) and short-lived ownership containers. There are no application
containers.

## Set up a fresh clone

Install:

- Git.
- Node.js 20, as in CI, and pnpm 9 (`npm install --global pnpm@9`).
- Python 3.12, as in CI.
- For Docker rows only, Docker Desktop with Linux containers, or Docker Engine.
  In WSL, turn on Docker Desktop's integration for your distribution.

`npm ci` installs the pinned Supabase CLI, 2.84.5, so don't install another. On
Windows, keep the checkout path short (about 50 characters at most). Under a
long path, the Next.js server can fail with
`Can't resolve '@sentry/nextjs'`. To contribute from a fork, clone it as
[CONTRIBUTING.md section 1](../CONTRIBUTING.md#1-workflow) describes.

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
browser tests and `npm run dev` all use it. Activation lasts for one shell, so
activate it again in each new terminal. If PowerShell blocks the activation
script, run `Set-ExecutionPolicy -Scope Process RemoteSigned` first.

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

If Docker is unavailable (`docker info` fails), these checks still run. Report
the browser and SQL checks as not run.

## Supabase projects

| Project | Started by | API port | Data | For |
| --- | --- | --- | --- | --- |
| `pheme-verify-<suffix>` | `verify_stack.py start` | 45321 | Deleted by its stop | Browser tests (use this by default) |
| `pheme` | `supabase start` | 45321 | Kept across stops | Manual development |
| `pheme-migrations` | `test_migrations.py` | 55321 | Reset by every harness run | SQL verification |

`pheme` and a `pheme-verify-*` project use the same ports, so only one can run
at a time. A `pheme-verify-*` project belongs to the checkout that started it.
The browser suite rewrites its three fixture accounts in whichever project it
runs against, so keep it off data you care about.

The Supabase CLI and the browser suite pick a project from
`SUPABASE_PROJECT_ID`. When it is unset, they mean `pheme`.

## Live browser tests

Check that nothing serves port 45321. This must print nothing:

```sh
docker ps --filter publish=45321 --format '{{.Names}}'
```

If it prints a name, see [Busy ports and projects](#busy-ports-and-projects).
Starting anyway fails and leaves a stopped claim and a record behind. Follow
[claim recovery](MIGRATIONS.md#reproducible-verification) to remove the claim,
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

The run ends with `5 passed`. It creates the fixture `user`, `admin` and
`super_admin` accounts, starts the backend on port 8100 and `next dev` on port
3100 with the stack's keys, and stops both when it finishes. The first start
downloads the Supabase images. A first test that times out while `next dev`
compiles usually passes on a rerun.

`pnpm e2e` uses `next dev`. Run `pnpm e2e:prod`, which builds first, when a
change affects rendering or hydration, or anything under `e2e/hygiene/`: its
session-token tests are skipped on `next dev`, and a skip is not a pass. CI
always tests a production build. Other commands and the test fixtures are in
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
python scripts/db/test_migrations.py
```

It prints each SQL test as it passes, then the file counts, and exits 0. After
a successful run, delete the project:

```sh
python scripts/db/stack_lock.py run --project pheme-migrations -- node_modules/supabase/bin/supabase stop --workdir .migration-test --no-backup
```

After a failed run, keep it for inspection.
[MIGRATIONS.md](MIGRATIONS.md#reproducible-verification) covers what the
harness checks and how to recover its claim.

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

## Busy ports and projects

These show who holds a project without printing any keys:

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
| Anything else | Follow [claim recovery](MIGRATIONS.md#reproducible-verification). |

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
| `verify_stack.py start` | `python scripts/db/verify_stack.py stop` | Test reports | That project's containers, volumes and record |
| `supabase start` (`pheme`) | `python scripts/db/stack_lock.py run --project pheme -- node_modules/supabase/bin/supabase stop` | Database and storage | Containers |
| `test_migrations.py` | the [SQL verification](#sql-verification) stop command | The generated `.migration-test/` config | That project's containers and volumes |
| `pnpm e2e` | stops its own servers; the Supabase project keeps running | Reports in `frontend/test-results/` and `frontend/playwright-report/` | nothing |
| Servers in your terminals | Ctrl+C | | |
| `npm run dev` | `npm run dev:stop` | Logs in `.dev/` | Process records |

After a failed run, leave its project running until you have looked at it, then
stop it with the same command. `pnpm exec playwright show-report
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
