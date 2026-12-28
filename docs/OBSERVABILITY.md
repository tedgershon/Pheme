# Observability and error handling

| Task | See |
| --- | --- |
| Trace a request across services | [Request context](#request-context) and [frontend reporting](#frontend-reporting) |
| Add or change an API error | [Error responses](#error-responses), [user-facing messages](#user-facing-messages) and [frontend handling](#frontend) |
| Map a stored function refusal | [Database error reasons](#database-error-reasons) |
| Configure or verify Sentry | [Configuration](#configuration), [data handling and verification](#data-handling-and-verification) and [deployment checks](HOSTED_DEVELOPMENT.md#verify-sentry) |

## Backend

[observability.py](../backend/observability.py) centralizes logging, Sentry
initialization, request/user context, `ErrorCode` and `AppError`. Routers use
these helpers rather than importing the Sentry SDK directly.

### Request context

`RequestContextMiddleware` reads or generates an `x-request-id`, returns it
on the response and clears request/user context after the request. A
caller-supplied ID is kept only when it is 1 to 128 characters of letters,
digits, `.`, `_` or `-`; otherwise a new one is generated. CORS exposes the
header so the browser can read it. Authentication attaches the profile UUID
with `set_user_context`, called from an `async def` dependency because a value
set on a worker thread does not reach the handler
([Blocking calls](../backend/README.md#blocking-calls)).
Production logging uses JSON; development logs include readable context.

### Error responses

`AppError(status_code, code, message, original=..., extras=...)` produces:

```json
{"detail": {"code": "MARKET_NOT_FOUND", "message": "Market not found."}}
```

When `original` is supplied, it captures the exception with an `error_code`
tag, request ID and diagnostic extras. Without `original`, a 4xx `AppError`
emits no event; a 5xx one is captured by the SDK's FastAPI integration, and
`before_send` adds its `error_code` tag. `before_send` drops the integration's
second capture of a 5xx `AppError` that already reported its `original`, so
each failure produces one tagged event. Keep diagnostic data out of the HTTP
message.

In practice, events carry the database-mapped codes raised in RPC `except`
blocks (betting, claims, resolution, disputes, admin review and resolution)
and `INTERNAL_ERROR`. Ordinary guard and validation errors, such as
`MARKET_NOT_FOUND` from a missing row, do not emit events.

### Validation and authentication failures

FastAPI request validation returns 422 with `VALIDATION_FAILED` and an
`errors` list of `field`, `message` and `type`. Field paths include the
location prefix, such as `body.title` or `body.options.0.label`.
Rejected inputs and Pydantic exception context are omitted. Unexpected
exceptions are reported by `RequestContextMiddleware`, while request and user
context are still set, with an `INTERNAL_ERROR` tag; it returns the generic
500 `INTERNAL_ERROR` envelope inside CORS so the browser can read it and its
request ID. The global `Exception` handler in `main.py` remains a fallback for
failures outside that middleware.

Every router and shared authentication use the envelope; no router raises a
plain `HTTPException`. Portfolio and leaderboard need no local error wrapper:
unexpected failures use the safe 500 path above. Framework errors such as an
unmatched route or unsupported HTTP method use the same envelope and retain framework headers.

Missing or rejected credentials return 401 `UNAUTHORIZED`, which the frontend
handles by refreshing or ending the session rather than showing the message
([AUTHZ_MATRIX.md §2](AUTHZ_MATRIX.md#rejected-sessions-and-the-return-path));
a missing profile
returns 400 `AUTH_PROFILE_INCOMPLETE`. Profile field/action validation uses
400 `VALIDATION_FAILED`. Missing and non-owned notification mutations both
return 404 `NOTIFICATION_NOT_FOUND`; owner success remains 200 with
`{"status":"ok"}`. An expired dispute or community-voting window returns 409
`RESOLUTION_WINDOW_EXPIRED`. Betting and claim RPC errors use specific codes
only for recognized database errors; diagnostic text never becomes the message.

### User-facing messages

For a structured API error, the frontend displays the backend's `message`.
The frontend supplies messages for network failures, cancellations and malformed
responses. Each domain code
has one HTTP status and one message, listed below, whichever route or condition
raises it. The generic codes `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`,
`VALIDATION_FAILED` and `INTERNAL_ERROR` instead carry a message that names the
failing field, resource or action, such as `Failed to place bet.` or
`Username must be 3 to 20 characters, using only letters and numbers.`. `VALIDATION_FAILED` is 400 for domain checks
and 422 for request-schema and dispute-explanation checks; `INTERNAL_ERROR` is
503 when the database client is not configured and 500 otherwise.
`MARKET_NOT_DISPUTED` is reserved and not raised.

Every error response uses this envelope. Framework routing errors return
`NOT_FOUND` (404, `Not found.`) for an unknown path and `METHOD_NOT_ALLOWED`
for a wrong method. Any other `HTTPException` that is not an `AppError` is a
bug: it is reported and answered as `INTERNAL_ERROR` (500).

<!-- BEGIN GENERATED error table: run `python tests/_error_table.py` from backend/ -->
| Code | Status | Message |
| --- | --- | --- |
| `ADMIN_CANNOT_CHANGE_OWN_ROLE` | 400 | Cannot change your own role. |
| `ADMIN_REQUIRED` | 403 | Admin access required. |
| `ADMIN_RESOLUTION_CREATOR_RESTRICTED` | 403 | You cannot resolve a market you created. |
| `AUTH_PROFILE_INCOMPLETE` | 400 | User profile not found. Please complete onboarding. |
| `AVATAR_CHANGED` | 409 | Your photo changed while you were editing. Select Save Changes to try again. |
| `BET_CREATOR_RESTRICTED` | 403 | You cannot bet on a market you created. |
| `BET_INSUFFICIENT_BALANCE` | 409 | Insufficient Tartan Coin balance. |
| `BET_INVALID_AMOUNT` | 400 | Bet amount must be positive. |
| `CLAIM_ALREADY_TODAY` | 409 | Already claimed today. |
| `CLAIM_AT_BALANCE_CAP` | 409 | Balance is at or above the 5,000 coin daily claim cap. |
| `COMMUNITY_VOTE_CREATOR_RESTRICTED` | 403 | Market creators cannot cast community votes on their own market. |
| `COMMUNITY_VOTE_DUPLICATE` | 409 | You have already voted on this market's resolution. |
| `CONTACT_DELIVERY_FAILED` | 503 | We couldn't send your request. Try again in a few minutes. |
| `CREATOR_FOLLOW_UP_UNAVAILABLE` | 409 | This market is no longer available for creator follow-up. |
| `DISPUTE_ALREADY_FILED` | 409 | You have already submitted a concern for this market. |
| `DISPUTE_BETTOR_RESTRICTED` | 403 | Bettors cannot vote on disputes for markets they bet on. |
| `DISPUTE_CREATOR_RESTRICTED` | 403 | Market creators cannot vote on disputes for their own market, and can file a concern only against an admin's proposal. |
| `DISPUTE_NOT_FOUND` | 404 | No dispute found for this market. |
| `DISPUTE_VOTE_DUPLICATE` | 409 | You've already voted. |
| `MARKET_ALREADY_BACKROLLED` | 409 | This market has already been backrolled. |
| `MARKET_ALREADY_RESOLVED` | 400 | Market is already resolved. |
| `MARKET_CLOSE_DATE_PASSED` | 409 | Market close date has passed. |
| `MARKET_NOT_ADMIN_REVIEW` | 400 | Market is not in admin review. |
| `MARKET_NOT_BINARY` | 400 | Multiple-choice markets can only be resolved as ambiguous here. |
| `MARKET_NOT_CLOSED` | 400 | Market must be closed before it can be resolved. |
| `MARKET_NOT_FOUND` | 404 | Market not found. |
| `MARKET_NOT_OPEN` | 409 | Market is not open for betting. |
| `MARKET_NOT_PENDING_RESOLUTION` | 400 | Market is not in its resolution period. |
| `MARKET_NOT_PENDING_REVIEW` | 400 | Market is not pending review. |
| `METHOD_NOT_ALLOWED` | 405 | Method not allowed. |
| `MULTICHOICE_DISABLED` | 400 | Only binary YES/NO markets are supported. |
| `NOTIFICATION_NOT_FOUND` | 404 | Notification not found. |
| `PROPOSER_RESTRICTED` | 403 | Another participant must review your proposal. |
| `RATE_LIMITED` | 429 | Too many requests. Try again later. |
| `RESOLUTION_NOT_CREATOR` | 403 | Only the market creator can do this. |
| `RESOLUTION_WINDOW_EXPIRED` | 409 | The resolution window has expired. |
| `SUPER_ADMIN_REQUIRED` | 403 | Super admin access required. |
| `USERNAME_TAKEN` | 409 | That username is taken. Choose another. |
<!-- END GENERATED error table -->

#### Regenerating the error table

[`backend/tests/_user_messages.py`](../backend/tests/_user_messages.py) mirrors
these messages. `test_endpoint_matrix.py` fails when an `AppError` message is
missing from it, or when a domain code has a second message or a second status.
The table is generated from that file and the statuses in the backend source.
After changing a message or status in the router and that file, run this from
`backend/`:

```sh
python tests/_error_table.py
```

`test_error_table.py`, part of `pytest`, fails when the committed table differs.

#### Displaying and testing messages

The frontend shows `userMessage` as the backend wrote it and does not reword it
for any code. Two documented adjustments apply: field errors drop Pydantic's
`Value error, ` prefix (see Frontend below), and `UNAUTHORIZED` is never shown.
Checks a page runs before it sends a request are form hints, not API messages:
an empty or non-numeric bet amount, an empty dispute explanation, and denial
notes. The bet form's balance check uses the backend's
`Insufficient Tartan Coin balance.`. Page-state text such as the claim card's
"Claimed! Come back tomorrow." is not an error message.

Public community-vote and badge reads resolve optional authentication, and
their local failure handlers capture the signed-in user with the event.
Anonymous reads remain public. A rejected bearer returns 401 so the browser can refresh its session. An Auth service failure is a
reported `503 INTERNAL_ERROR` on public and protected routes alike.

### Database error reasons

A stored function that refuses a request for an expected domain reason says
which one in a machine field, so a router never reads the message. A function
raises each expected refusal as:

```sql
RAISE EXCEPTION 'Insufficient balance'
    USING DETAIL = 'pheme.reason=bet.insufficient_balance';
```

- The SQLSTATE stays the default `P0001`. The reason is `pheme.reason=` plus
  `<domain>.<reason>` in lowercase letters, digits and underscores; PostgREST
  returns it as the error's `details`.
- The prose is for logs and may be reworded in a later migration without
  changing any response. Do not add a router branch on message text, a
  substring or `str(exc)`.
- A reason is append-only: once released it is never renamed or given a second
  meaning. A reason carries no user, balance or other private data.
- A router reads it with `rpc_reason(exc)` from
  [rpc_errors.py](../backend/rpc_errors.py), which accepts only a `P0001` error
  whose details match the grammar exactly, and maps each reason it expects to an
  `AppError`. Anything else (no reason, a reason the route does not map, a
  constraint or connection error, or prose that merely resembles a refusal)
  returns `INTERNAL_ERROR` with the error captured, so a database change that
  breaks the mapping is reported rather than silently mislabelled.
- Each function's reasons are checked against the real function in a SQL test
  under [supabase/tests/](../supabase/tests/), which also fails when a `RAISE
  EXCEPTION` has no reason, and in pytest through the HTTP response.

Rollout: apply the migration first, then deploy the backend. The migration keeps
the SQLSTATE and message, so the previous backend keeps working against it. A
backend deployed before its migration answers every refusal of that function
with `INTERNAL_ERROR` and reports it, until the migration is applied; no
balance changes, because the function refused. Rolling the backend back is
safe at any time. #211's generated table above still lists each
`ErrorCode` and status: that scan reads literal `AppError` calls, so keep the
status, code and message literal in the `if reason == ...` branch.

`place_bet` is the pilot
([20261219000000](../supabase/migrations/20261219000000_bet_error_reasons.sql)):

| Reason | Status and `ErrorCode` |
| --- | --- |
| `bet.invalid_amount` | 400 `BET_INVALID_AMOUNT` |
| `bet.market_not_found`, `bet.user_not_found` | 404 `NOT_FOUND` |
| `bet.market_not_binary` | 400 `MULTICHOICE_DISABLED` (not reported) |
| `bet.creator_restricted` | 403 `BET_CREATOR_RESTRICTED` |
| `bet.market_not_open` | 409 `MARKET_NOT_OPEN` |
| `bet.market_closed` | 409 `MARKET_CLOSE_DATE_PASSED` |
| `bet.insufficient_balance` | 409 `BET_INSUFFICIENT_BALANCE` |
| `bet.invalid_side` | none: `PlaceBetRequest` accepts only YES and NO, so it is an internal failure if it ever arrives |

The request schema also refuses a bet amount that is not a finite number above
zero (`NaN`, `Infinity`, zero, negatives and amounts that overflow a float)
with a 422 `VALIDATION_FAILED` field error on `body.amount` before any database
call. Positive fractions remain valid; the balance change stays in
`place_bet`.

Routers that still branch on message text, to move to reasons one RPC at a
time in the same way:

| Router | RPC |
| --- | --- |
| `routers/admin.py` | `admin_backroll_market`, `admin_resolve_market`, `review_market`, `admin_propose_resolution`, and the dashboard reads in `_dashboard_rpc` |
| `routers/auth.py` | `claim_daily_tartan_coins`; the username-taken branch matches the `profiles_username_key` constraint name in a `23505` message |
| `routers/markets.py` | `propose_resolution`, `file_dispute` (matches `str(exc)` without checking the SQLSTATE), `cast_dispute_vote` |
| `routers/resolution.py` | `cast_community_vote` |

### Contact form delivery

`POST /api/contact` sends the operator a notification through SMTP
(`backend/services/contact_delivery.py`). The recipient address comes from
private server configuration and must not reach Sentry or the logs. SMTP
errors can quote the recipient, so a failure is reported as a
`ContactDeliveryError` whose message names only the failure class (for
example `SMTP delivery failed: SMTPRecipientsRefused`), raised without its
original exception, and tagged `CONTACT_DELIVERY_FAILED`. The requester's
address and message are request data, which the SDK does not send
(`send_default_pii` is off). `backend/tests/test_contact.py` checks the
captured events for both addresses.

## Frontend

`frontend/src/lib/api.ts` exposes `ApiError` and `parseApiError`.
Every backend error is the envelope `{"detail": {"code", "message", "errors"?}}`;
`ApiError` exposes its `code`, `userMessage` and `fieldErrors`. A body outside
that contract (plain text, malformed JSON or another shape) is a contract
violation: it gets code `INVALID_RESPONSE` and the message "The server sent an
unexpected response." and is reported. The `raw` property is diagnostic data;
do not render it.

Use `parseApiError(error, fallback)` to normalize API errors, cancellations,
network failures and unknown exceptions. Consumers must map full
backend field paths to their form inputs: paths arrive as `body.<field>` (for
example `body.title`), and Pydantic messages carry a `Value error, ` prefix.
`frontend/src/features/market-proposals/market-form.ts` (`mapFieldErrors`)
normalizes both for the create-market form.

### Frontend reporting

Browser Sentry is initialized in `frontend/instrumentation-client.ts`, the
file Next.js loads in the browser; Turbopack, the default bundler, ignores the
older `sentry.client.config.ts` name. Server and edge runtimes use
`sentry.server.config.ts` and `sentry.edge.config.ts` through
`instrumentation.ts`, whose `onRequestError` reports server rendering errors.
`src/app/global-error.tsx` reports React render errors. `SessionProvider`
attaches only the user UUID and clears it on sign-out.

The fetch helper reports 5xx API responses and any `INVALID_RESPONSE` with
`error_code`, `http_status` and `request_id` tags; the last matches
`extra.request_id` on the backend event for the same request. Other 4xx
responses are expected outcomes and are not reported. The reported path omits the query string. `ApiError.requestId`
exposes the ID to callers.

`withSentryConfig` uploads source maps when `SENTRY_AUTH_TOKEN` is set at build
time. Its organization/project default to `pheme-mh`/`pheme-frontend` and can
be overridden with `SENTRY_ORG`/`SENTRY_PROJECT`. The organization also has a
`pheme-backend` project; the backend reports through its own DSN and has no
slug setting.

## Configuration

| Setting | Purpose |
| --- | --- |
| Backend `SENTRY_DSN` | Enables server event delivery; leave blank locally to disable |
| Backend `SENTRY_ENVIRONMENT` | Defaults to development; production also disables API schema routes |
| Backend `SENTRY_RELEASE` | Optional; when unset, `resolve_release` uses Vercel's `VERCEL_GIT_COMMIT_SHA`, then the SDK's own detection (the local Git commit) |
| Backend `SENTRY_TRACES_SAMPLE_RATE` | Defaults to 0.1 |
| Frontend `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | Browser configuration |
| Frontend `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | Server/edge configuration |
| Build `SENTRY_AUTH_TOKEN` | Privileged source-map upload credential; never expose through a public variable |
| Build `SENTRY_ORG`, `SENTRY_PROJECT` | Optional source-map upload target overrides |

The Sentry build plugin sets the frontend release at build time and also
detects `VERCEL_GIT_COMMIT_SHA`, so on Vercel the frontend and backend report
the same commit.

Templates are in the backend and frontend environment example files. SDK code
does not establish that hosted projects, alerts or source-map uploads are
configured. Verify a deployed event, correct environment/release, a readable
stack and source-map upload with the smoke test in
[HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md#verify-sentry).

## Data handling and verification

Avoid account names, email, tokens and keys in diagnostics. The backend SDK
does not record stack-frame local variables: they hold the full profile row
and the raw ASGI headers, including the bearer token and cookies. Its event
scrubber replaces `andrew_id`, `email`, `display_name`, `access_token`,
`refresh_token` and the SDK's default credential keys at any depth (extras,
request data, breadcrumb and span data). It also replaces `http.query`, the
query string of outgoing Supabase requests, whose PostgREST filters can carry
search text. `before_send` filters the `authorization`, `cookie` and
`x-api-key` headers, and in the inbound query string the `q` and `after`
parameters (the super-admin user directory's filter and Andrew ID cursor) and
identifier-named parameters. The browser config
removes `andrew_id` from `event.user`. These are key-based filters; free text
in an exception message is not scrubbed. Use UUIDs and minimal relevant
context.

### Backend checks

From `backend/`, run:

```sh
pytest tests/test_error_envelope.py tests/test_market_errors.py tests/test_rpc_error_handling.py tests/test_remaining_router_errors.py tests/test_bet_error_reasons.py tests/test_authorization_inventory.py tests/test_sentry_capture.py
```

The `sentry_events` fixture builds the SDK client from the production
`sentry_options()` (integrations, scrubber and hooks) with an in-memory
transport. `test_sentry_capture.py` covers one tagged event per failure,
request/user context on unhandled errors, CORS on the 500 response and
scrubbing. The endpoint matrix tests also require every event a failing cell
captures to carry the response's `error_code`, request ID and user. Together
they exercise every `ErrorCode` raised with `original`.

These tests exercise response safety, in-memory Sentry capture, notification
owner/non-owner behavior, and the full mounted-route dependency inventory.
They use isolated API fixtures, not a hosted database; they do not establish
SQL/RLS correctness or deployed Sentry delivery. The
development-only `POST /api/__sentry-test` requires admin authorization.
With `SENTRY_ENVIRONMENT=production`, that route is absent and `/docs`,
`/redoc` and `/openapi.json` are disabled.

### Frontend checks

From `frontend/`, run `pnpm test` for the API error-parser and 5xx reporting
tests. `pnpm e2e e2e/error-toasts/` checks, against the real backend, that each
reachable code shows its message from the table above
([frontend/e2e/README.md](../frontend/e2e/README.md#error-messages)).
