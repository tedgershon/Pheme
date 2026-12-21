# Pheme backend

FastAPI handles authentication, market actions and queries. PostgreSQL RPCs
perform transactional bets, claims and settlement; the Python state machine
coordinates deadline-based transitions.

## Setup

Use Python 3.12. Create the virtual environment at the repository root, not
in this directory: the browser tests and `npm run dev` start the backend with
`.venv` there. `requirements-dev.txt` adds the pinned Ruff, pytest and
Schemathesis versions to the runtime requirements, as CI installs them. From
the repository root:

```sh
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements-dev.txt
cp backend/.env.example backend/.env
```

PowerShell equivalents for activation and copying:

```powershell
.\.venv\Scripts\Activate.ps1
Copy-Item backend/.env.example backend/.env
```

Run the commands below from this directory with that environment active.

Configure `SUPABASE_URL` and `SUPABASE_KEY` in `.env`. The
`SUPABASE_SERVICE_ROLE_KEY` is required on the backend for trusted operations including market normalization, reviews, bets, claims and reminder dispatch. Never put it in frontend public variables.
`config.py` defines all settings; `CORS_ORIGINS` is a JSON array and defaults
to `["http://localhost:3000"]`. Match it to the frontend origin. Optional
`CORS_ORIGIN_REGEX` also allows origins that change per deployment, such as
Vercel previews; it must match the whole origin and should be anchored to your
own project and team. See
[HOSTED_DEVELOPMENT.md](../docs/HOSTED_DEVELOPMENT.md#deploy-to-vercel).

Use [MIGRATIONS.md](../docs/MIGRATIONS.md) for the canonical bootstrap.
Auth signups are restricted to `@andrew.cmu.edu` by the domain trigger.

```sh
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

`GET /` is the health check. Interactive API docs are at `/docs` in
development; `SENTRY_ENVIRONMENT=production` disables the docs, ReDoc and
OpenAPI HTTP routes.

## Database identity

A route names the identity of each database request in its signature, with a
dependency from `dependencies.py`:

| Dependency | Runs as | Use for |
| --- | --- | --- |
| `AnonymousDatabase` | the `anon` role, whoever is calling | public reads |
| `CallerDatabase` | the signed-in caller, so RLS policies see `auth.uid()`; `anon` for a guest | the caller's own rows, and functions that check the caller |
| `ServiceDatabase` | the service role, which bypasses RLS | trusted writes, and reads the route itself limits |

A caller's token is used only after Supabase Auth has accepted it for that
request. Each handle belongs to one request and keeps its credentials, so
nothing is set or restored between requests. All handles share the gateway's
connection pools, which hold no credentials or cookies (`database.py`).

## Row limit

PostgREST returns at most 1,000 rows per request (`max_rows` in
`supabase/config.toml`) and gives no sign that it stopped there. This covers
tables and functions that return rows. Decide which kind of read a route makes:

- **A complete total or set.** Aggregate in SQL and return one value, such as
  `jsonb` or an array: `market_tallies`, `market_participants`,
  `admin_platform_stats`. For one count, use `count="exact", head=True`. Never
  count or sum returned rows. Each request reads its own snapshot, so values
  that must agree come from one function: `caller_vote_tallies` returns the
  totals with the caller's own vote.
- **Every row.** Page by a unique key (`.order("id").gt("id", last)`), so a
  row that leaves the set does not shift the next page past another. See
  `_advance_due_proposals` in `routers/admin.py`.
- **The first rows of an order.** Sort in the query, then `limit`. Expose a
  computed sort key as a SQL function on the table, such as `yes_no_pool`.
- **A bounded list.** Give it an order with a unique last key and an explicit
  limit, and say so in the docstring.

These lists are bounded:

| Route | Returns |
| --- | --- |
| `GET /api/markets/{id}/community-votes`, `/dispute/votes` | the first 1,000 votes; `/tally` counts them all |
| `GET /api/markets/{id}/bets` | one page, newest first |
| `GET /api/admin/markets/review` | the oldest 1,000 pending, latest 50 approved and latest 50 denied |
| `GET /api/admin/markets/admin-review` | the 1,000 earliest to close |
| `GET /api/markets/resolutions` | the newest 1,000 of each status |

The HTTP fixtures in `tests/conftest.py` apply the same limit.

## Blocking calls

The Supabase client is synchronous: a call holds its thread until Supabase
answers. On the event loop, that would stop every other request in the process.
So write a handler or dependency that uses the database, or anything else that
blocks, as a plain `def`. FastAPI then runs it on a worker thread:

```python
@router.get("/rewards/badges")
def get_badge_definitions(anon: AnonymousDatabase):
    return anon.table("badge_definitions").select("*").execute().data
```

Use `async def` when the function awaits something, or does no I/O at all (like
most of `dependencies.py`). If it also needs the database, move that part to a
worker thread with `run_in_threadpool`:

```python
from starlette.concurrency import run_in_threadpool

def open_markets(anon):
    return anon.table("markets").select("id, title").eq("status", "open").execute().data

@router.get("/example")
async def example(anon: AnonymousDatabase):
    async with httpx.AsyncClient() as client:
        news = await client.get(NEWS_URL)
    return {"news": news.json(), "markets": await run_in_threadpool(open_markets, anon)}
```

- The shared HTTP fixtures reject Auth's `get_user()` and table or RPC
  `execute()` calls on the event loop. You can build a query there and use
  `await run_in_threadpool(query.execute)` to send it. The fixtures do not
  detect other blocking calls, such as SMTP or `time.sleep`.
- A worker thread runs in a copy of the request's context. It sees the request
  ID, user and Sentry scope, but a `ContextVar` it sets is lost when it returns.
  That is why `get_caller`, which records the user, is `async def`.
- If the server cancels the request task during authentication, the worker
  finishes the token and profile checks and the handler does not start.
  Once the bet handler starts, it finishes both the bet and the badge check,
  even on cancellation. Keep those calls together in the same function.
  Each RPC is still its own database transaction. A client disconnect alone
  does not cancel the task in Uvicorn.
- A process has 40 worker threads. When slow calls hold them all, further
  requests wait for a free one.
- The first request initializes the shared gateway on a worker thread because
  HTTPX loads TLS certificates synchronously. Later requests reuse the gateway.
- The gateway uses HTTP/1.1 because threads cannot safely share `httpcore`'s
  HTTP/2 connections. Local Supabase never negotiates HTTP/2, so local runs
  would not show that problem.

## Response contracts

A route's success response is written down twice, as its `response_model` (which
is what OpenAPI publishes) and as the TypeScript type its client function
returns. Keep the two equal and tested, route by route. No whole-client
generator is required.

- Give the route a `response_model`: a model, `list[Model]`, or a union. Return
  the data the model describes and let FastAPI validate it. List the error
  statuses with `error_responses`.
- A route that answers differently by action declares each answer as its own
  model and publishes their union. Do not merge them into one model whose
  fields are all optional. `POST /api/admin/markets/{id}/review` is the example:
  approving returns `ReviewApprovalResponse` and denying returns
  `list[ReviewedMarket]` (`ReviewMarketResponse` in `schemas/market.py`).
- To model a stored row, name every column and give each column that can be
  empty a `None` default. Set `json_schema_serialization_defaults_required`, so
  the schema lists every key the response always sends. A column added later
  reaches the response only when you add it to the model.
- Changing a shape that a caller reads is a breaking change. Add the new shape
  beside the old one, move the callers, then retire the old one in a later
  change. Do not alter a shape and its callers in one step.
- On the client, declare an interface with the same field names in
  `frontend/src/lib/types.ts` and return it from the function in
  `frontend/src/lib/api.ts`; never `Promise<unknown>`. When the answer depends
  on a field of the request, overload the function on that field.
- Test the route through the HTTP fixtures. Validate each real response against
  the schema in `app.openapi()` with `jsonschema`, and show that the schema
  rejects a wrong shape. Compare the `types.ts` interface with the published
  schema as text, so the check runs without a frontend build.
  `tests/test_admin_review_response.py` is the pattern; add a Vitest case that
  assigns the client's result to the declared type, so `tsc` checks the
  overloads.

## Checks and implementation references

```sh
ruff check .
pytest
```

`tests/test_schemathesis.py` skips itself before importing Schemathesis or
Hypothesis unless `SCHEMATHESIS=1`, so ordinary collection does not need them.

The shared `backend/tests/conftest.py` fixtures provide a session `app_client`,
`as_role("anon" | "user" | "admin" | "super_admin")`, and `seed_market` /
`seed_bet` factories for HTTP tests. The role fixture uses stable profile IDs
and per-request bearer headers; authentication still passes through the real
`get_current_user` dependency. The fixture's gateway (`FakeGateway`) serves
every database identity from an in-memory stub and records which identity
opened each table or function. Factory rows are removed after each test.
`seed_bet` only creates an overlay row; it does not verify balance or pool
updates. `tests/test_request_identity.py` runs the real gateway on an in-memory
transport to check each request's identity across overlapping requests and
failures. `tests/test_event_loop.py` uses the same setup to check that a slow
Supabase call does not hold up an unrelated request.

For SQL, RLS, ledger, and concurrency behavior, use the disposable Supabase
database suite from the repository root with Docker and `npm ci`:

```sh
python scripts/db/test_migrations.py
```

That harness resets only its own `pheme-migrations` project. Neither the HTTP
fixtures nor the database suite read application `.env` files, and neither
requires hosted project credentials.

- [Authorization policy](../docs/AUTHZ_MATRIX.md)
- [Product lifecycle and architecture](../docs/PROJECT_SPECS.md)
- [Data model](../docs/DATA_MODEL.md)
- [Error envelopes, request IDs and Sentry](../docs/OBSERVABILITY.md)

Keep balance writes in SQL transactions and use the shared lifecycle service
rather than introducing a separate settlement path.

## Run Schemathesis locally

From `backend/`, with the development requirements installed as above, opt in
to the OpenAPI response and anonymous access checks:

```sh
SCHEMATHESIS=1 pytest tests/test_schemathesis.py -v
```

In PowerShell, set `$env:SCHEMATHESIS = '1'` before running pytest and use
`Remove-Item Env:SCHEMATHESIS` afterward to restore the default skip.

The suite calls FastAPI in process with the in-memory database and Sentry
transport. Update `PUBLIC_ENDPOINTS` in `tests/test_schemathesis.py` when an
operation becomes public in [the authorization matrix](../docs/AUTHZ_MATRIX.md#7-api-endpoint-matrix).

In GitHub Actions, set the repository variable `SCHEMATHESIS` to `1` or
select **Run the optional backend schema checks** when manually running CI.
The soft gate runs after the regular backend job and uploads its own JUnit
report. Failures appear in the job log and do not block merge.
