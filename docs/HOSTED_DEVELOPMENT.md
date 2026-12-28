# Hosted Supabase with local application servers

Pheme currently uses one hosted Supabase project for manual development, with
the option to prepare that same project for production later. Local Docker
Supabase remains the disposable migration/test target. No database,
accounts, OAuth credentials or balances from the earlier prototype are reused.

| Task | Start here |
| --- | --- |
| Prepare a hosted project | [Connect and migrate](#connect-and-migrate), then [configure Google and application URLs](#configure-google-and-application-urls) |
| Use an existing hosted project locally | [Configure and run the local applications](#configure-and-run-the-local-applications) |
| Deploy frontend and backend | [Deploy to Vercel](#deploy-to-vercel) and [configure contact delivery](#contact-form-delivery) |
| Prepare for launch | [Production readiness](#production-readiness), [operator verification](#operator-account-and-verification) and [Sentry checks](#verify-sentry) |

The project name alone does not isolate environments. Never reset a hosted
database or run test writes from previews against the live production database.

## Hosted development

### Connect and migrate

[Set up the checkout](LOCAL_DEVELOPMENT.md#set-up-a-fresh-clone), which
installs the pinned CLI. From the repository root:

```powershell
npx --no-install supabase login
npx --no-install supabase projects list
npx --no-install supabase link --project-ref PROJECT_REF
npx --no-install supabase migration list --linked
npx --no-install supabase db push --linked --dry-run
```

Confirm the linked reference is the intended project and inspect its public
schema. For a fresh project with an empty application schema and migration
history, the dry run should list every version in
[`supabase/migrations/`](../supabase/migrations/), starting with the baseline.
For a project already on this chain, compare the dry run with the versions
still pending in the linked migration list. After reviewing the dry run:

```powershell
npx --no-install supabase db push --linked
npx --no-install supabase migration list --linked
```

The second command must show matching local/remote migration versions. These
commands were used for the initial hosted bootstrap on 2026-11-15. Never apply
the fresh baseline to an existing application schema. Do not use a hosted
reset to apply an upgrade.

#### Projects created before the baseline

If the linked project lists versions from the retired chain
(`20261114000000` through `20261128000000`), the repository provides no
in-place upgrade to `20261129000000`. Preserve the existing project and its
migration history. To set up the current schema, link a fresh, empty project
and follow [Connect and migrate](#connect-and-migrate). Configure OAuth and
bootstrap the operator account for the new project using the sections below.

### Configure Google and application URLs

Use an independent Google OAuth **Web application** client for Pheme. Select
the External audience and add intended test users while in Testing mode.
Use only the basic identity scopes (`openid`, `email`, `profile`).

| Setting | Development value |
| --- | --- |
| Google authorized JavaScript origin | `http://localhost:3000` |
| Google authorized redirect URI | `https://PROJECT_REF.supabase.co/auth/v1/callback` |
| Supabase Auth Site URL | `http://localhost:3000` |
| Supabase Auth additional redirect URL | `http://localhost:3000/sign-in/callback` |

In the hosted Supabase dashboard, open Authentication → Sign In / Providers →
Google, enter the new client ID/secret, enable Google, and save. Keep nonce checks
enabled. A saved credential does not imply the provider's enable switch is on.
The project's `/auth/v1/settings` response must report Google enabled.

Configure hosted Auth URLs in its dashboard. Local `supabase/config.toml` and
root `.env` configure Docker and do not automatically configure hosted Auth.
Do not push the complete local config into the hosted project. Store Google
secrets in Supabase's provider settings, never in frontend environment variables.

For public launch, see [Production branding and consent](#production-branding-and-consent).

### Configure and run the local applications

With the CLI logged in and linked to the intended project:

```powershell
.venv/Scripts/python.exe scripts/configure_hosted_env.py --project-ref PROJECT_REF
```

This reads that project's API keys through the CLI without printing them. It
writes ignored `backend/.env` and `frontend/.env.local`, preserving unrelated
settings, including any `CONTACT_*` delivery settings of your own. Only the
anon key reaches the frontend; the service-role key stays in the backend.
Session validation uses hosted Supabase Auth, so the backend
does not need a copied JWT signing secret. The helper changes app environment
files only; it does not change database data or hosted configuration. Add
`--mail mailpit` to send contact requests to the local test mailbox while using
the hosted database. Run `scripts/env_status.py` to see the database and mail
mode now in effect, without credentials
([details](LOCAL_DEVELOPMENT.md#database-target-and-contact-mail)).

Restart both application servers using the commands in
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#environment-files-and-application-servers).
Use `http://localhost:3000/sign-in` for sign-in. Confirm the API's market reads reach
the hosted project and browser requests pass the configured localhost CORS check.

## Deploy to Vercel

The frontend and backend are separate Vercel projects importing the same
repository. Before launch both use this hosted Pheme project; after it becomes
production, Preview must point at a non-production project instead.

### Project settings and credentials

| Project | Root Directory | Environment variables (Production and Preview) |
| --- | --- | --- |
| Backend | `backend` | `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `CORS_ORIGINS`, `CORS_ORIGIN_REGEX`, and the `CONTACT_*` delivery settings ([below](#contact-form-delivery)) |
| Frontend | `frontend` | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_AUTH_TOKEN` (optionally `SENTRY_ORG`, `SENTRY_PROJECT`) |

- [backend/vercel.json](../backend/vercel.json) routes every path to `main.py`.
  The service-role key belongs to the backend project only.
- Add variables by hand rather than through the Supabase marketplace
  integration, which copies the service-role key and database URLs into every
  project it links.

### Sentry environments and releases

- Use a non-production `SENTRY_ENVIRONMENT` such as `staging` until launch,
  and the same value for the frontend's `NEXT_PUBLIC_SENTRY_ENVIRONMENT` and
  `SENTRY_ENVIRONMENT`. Never use `development` on a deployment: it mounts
  `/api/__sentry-test`.
- The backend and frontend use separate Sentry projects and DSNs. The frontend
  `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` hold the same frontend DSN.
  `SENTRY_AUTH_TOKEN` is an organization token used only at build time to
  upload source maps; never give it a `NEXT_PUBLIC_` name. Set
  `SENTRY_ORG`/`SENTRY_PROJECT` when the Sentry slugs differ from the defaults
  in [next.config.ts](../frontend/next.config.ts).
- Leave `SENTRY_RELEASE` unset: the backend's `resolve_release` and the
  frontend's Sentry build plugin both use Vercel's `VERCEL_GIT_COMMIT_SHA`.
  This requires the project setting that exposes system environment variables
  (on by default).

### API URLs, CORS and redirects

- `NEXT_PUBLIC_*` values are fixed at build time; redeploy after changing them.
- In Production, point `NEXT_PUBLIC_API_URL` at the backend's production
  domain. For Preview, use a backend connected to a non-production database.
  A backend preview behind Deployment Protection answers browser requests
  with a login page.
- Set backend `CORS_ORIGINS` to a JSON array containing the frontend's
  production domain (and `http://localhost:3000` if local servers share the
  backend). Set `CORS_ORIGIN_REGEX` to
  `https://<frontend-project>-[a-z0-9-]+-<team-slug>\.vercel\.app`, which matches
  both `<project>-<hash>-<team>` and `<project>-git-<branch>-<team>` preview
  URLs. The pattern must match the whole origin and credentials are allowed,
  so never widen it to all of `vercel.app`. Redeploy the backend afterwards.
- In Supabase Auth → URL Configuration, add the redirect URLs
  `https://<frontend-domain>/sign-in/callback` and
  `https://*-<team-slug>.vercel.app/**`. The Google client is unchanged because
  its redirect URI is the Supabase callback.

### Deployment checks

- Confirm the backend returns `{"status": "ok", ...}` for `GET /`.
- Sign in with Google on the deployed frontend. Confirm the redirect returns
  to the Vercel site and the session survives reload. Repeat on a preview.
- Load markets and check the browser console for CORS errors.
- Upload and remove an avatar on a test account.

### Contact form delivery

The public form at `/contact` posts to the backend, which emails each request
to a monitored inbox through SMTP. Set these on the **backend** project only,
as sensitive variables. They never belong in the repository, a
`NEXT_PUBLIC_` variable or the frontend project.

| Variable | Value |
| --- | --- |
| `CONTACT_RECIPIENT` | The monitored inbox that receives requests. |
| `CONTACT_SENDER` | The From address, which the SMTP account must be allowed to send from, for example `Pheme contact form <account@example.com>`. |
| `CONTACT_SMTP_HOST`, `CONTACT_SMTP_PORT` | The provider's SMTP server, usually port `587` (or `465`). |
| `CONTACT_SMTP_SECURITY` | `starttls` for port 587 or `ssl` for port 465. |
| `CONTACT_SMTP_USERNAME`, `CONTACT_SMTP_PASSWORD` | The SMTP login, such as an app password; never an account's main password. |
| `CONTACT_CLIENT_LIMIT_PER_HOUR`, `CONTACT_OVERALL_LIMIT_PER_HOUR` | Optional. Accepted requests per hour on one server instance from one client (default `5`) and in total (default `30`). |

The recipient may be the operator's personal inbox. Changing it later means
changing `CONTACT_RECIPIENT` (and, for a new provider, the SMTP settings) and
redeploying the backend; no code changes. With any value missing, every
submission returns `503 CONTACT_DELIVERY_FAILED` and the form asks the visitor
to try again later.

#### Handling replies and deletion requests

Each notification has the request type in its subject (`Pheme support
request`, `Pheme privacy request` or `Pheme account deletion request`) and the
requester's typed address as Reply-To. The requester receives no email from
the form. While the recipient is a personal inbox, use it for intake only:
an ordinary reply would come from that personal address. Before replying to
anyone, set up and verify a public-safe sender or alias whose From and
Reply-To addresses, and any quoted text, keep the private address hidden. For
an account-deletion request, send a confirmation request to the account's
`@andrew.cmu.edu` address and delete nothing until it is approved, as the form
tells the requester. A deletion request may arrive without a message.

#### Verifying contact delivery

To verify a deployment, sign out and submit one request of each type at
`/contact` with a test reply address. Each shows the confirmation and arrives
in the inbox with the expected subject and Reply-To. To check the failure
path, temporarily set `CONTACT_SMTP_PASSWORD` to a wrong value on a preview
deployment: the form shows "We couldn't send your request. Try again in a few
minutes." and neither the page nor the network response names the inbox.
Keep personal addresses out of screenshots, issue comments and test evidence.

## Production readiness

Before the hosted project serves real users, remove controlled test data
through a reviewed procedure. Configure production URLs, backups and release
checks. After launch, run destructive tests only locally or in a separate
non-production environment. A separate hosted staging project is optional.
Keep Preview on a non-production database.

Verified/published Google branding is a later public-launch task in
[issue #44](https://github.com/tedgershon/Pheme/issues/44). Until then, Google may
display the Supabase authentication domain on the consent screen.

### Production branding and consent

Use `https://pheme-us.vercel.app` as the homepage, `/privacy-policy` for
the privacy policy and `/terms-of-service` for the terms on that same origin.
If Search Console supplies an HTML verification tag for the homepage
URL-prefix property, set `GOOGLE_SITE_VERIFICATION` in the frontend Vercel
Production environment to
its `content` value. Redeploy and verify ownership with a Google account
that owns or edits the OAuth project. Keep the tag configured for rechecks.

In the Google web client, confirm the production JavaScript origin and the
exact Supabase callback `https://frwdnjkeubdueibzmjjv.supabase.co/auth/v1/callback`.
Supabase then returns the browser to `https://pheme-us.vercel.app/sign-in/callback`.
After Google approves the branding, publish it. From the production sign-in
page, choose **Continue with Google** and check that Google's **Choose an
account** screen identifies **Pheme** in its “to continue to” line. Complete
sign-in with an eligible account and check the return path and role. Record
the chooser wording in [#44](https://github.com/tedgershon/Pheme/issues/44).

### Operator account and verification

Ordinary signup still requires an Andrew email. Before an external operator
account signs in, use `scripts/db/allow_signup_email.sql` against the **hosted**
database. After real Google sign-in confirms the intended identity, use
`scripts/db/bootstrap_super_admin.sql` against the same database with its UUID.
See [initial super-admin setup](MIGRATIONS.md#initial-super-admin) for the
`psql` command. The Docker commands in the local guide affect only the
Docker database.

The hosted operator run used the Supabase Management API to execute the same
bootstrap SQL transaction, substituting the verified UUID for the psql input and
checking the expected email again before promotion. No passwords, access tokens,
or user-specific approvals are committed. Signup approval and role promotion
are separate actions; the role script refuses to replace another super-admin.

Record real sign-in/callback success, confirmed profiles, one 1,000-coin initial
grant per new user, ordinary/admin role separation, and successful admin/user
management access. Read-only database checks corroborate browser results but
do not replace them. Detailed operator evidence belongs in the setup issue.

### Verify Sentry

Run this after changing Sentry settings or the error-reporting code. It uses
real failures and needs no fault-injection route. Record each event link.

1. **Tagged handled error.** While the daily claim is available, open
   `/portfolio` in two tabs and claim in both. The second shows "Already
   claimed today." Its backend event has `error_code` `CLAIM_ALREADY_TODAY`,
   `user.id` equal to your profile UUID, `extra.request_id`, the staging
   environment and the deployed commit as its release.
2. **Unhandled error and correlation.** Use a real unhandled API failure on
   a non-production deployment. `GET /api/markets/{id}` treats a value like
   `not-a-uuid` in `/markets/not-a-uuid` as a slug. A missing slug returns
   404. For a 500 response, note its
   `x-request-id` in the browser's network panel. Expect a backend event
   tagged `INTERNAL_ERROR` with that `extra.request_id` and a browser
   `ApiError` event in the frontend project tagged with the same `request_id`
   and `http_status` `500`. Server prefetch may add a separate event with
   its own request ID. If no such failure is available, record this check
   as unverified.
3. **Readable stack and source maps.** The browser event's stack shows
   original source such as `src/lib/api.ts`, not minified chunks. The release
   under Settings → Source Maps lists an uploaded artifact bundle.
4. **Privacy.** In both events, the `authorization` and `cookie` headers show
   `[Filtered]`; frames have no local variables; no `andrew_id`, email,
   display name or token value appears in tags, extras, request data or
   breadcrumbs. The user context contains only the UUID.
5. **Alerts.** Alert rules that notify people filter on
   `environment:production`, so staging and preview events do not page anyone.
6. **Disabled locally.** With `SENTRY_DSN` unset, the backend logs
   `Sentry DSN not set; skipping Sentry init` and requests behave normally.
