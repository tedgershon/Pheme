# Contributing to Pheme

Work is tracked in [GitHub Issues](https://github.com/tedgershon/Pheme/issues).
Keep durable behavior and operational documentation in [docs/](docs/README.md).
Feature proposals, implementation plans and acceptance criteria belong in issues.

By submitting a contribution, you agree to license it under the
[GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`).

## 1. Workflow

1. Pick an unassigned [ready issue](https://github.com/tedgershon/Pheme/issues?q=is%3Aissue+is%3Aopen+label%3Aready+no%3Aassignee+-label%3Ablocked+-label%3Ain-progress).
   Check for open prerequisites and recent claims. If the issue is still
   available, comment to claim it. A maintainer assigns it and replaces
   `ready` with `in-progress`. For new work, open an issue to agree on scope.
   Typos and small documentation fixes can go straight to a pull request (PR).
2. Fork `tedgershon/Pheme` on GitHub and clone your fork. In that clone,
   `origin` points to your fork. Add the project remote once, then fetch and
   branch from the latest `upstream/main`. For example:

   ```sh
   git remote add upstream https://github.com/tedgershon/Pheme.git
   git fetch upstream
   git switch -c docs/local-setup upstream/main
   ```

3. [Set up your checkout and choose checks](docs/LOCAL_DEVELOPMENT.md).
   Maintainers manage hosted credentials, migrations and deployments.
   One commit is fine for a small fix. Split larger changes into logical
   commits that each leave the codebase valid.
4. Run the [local checks](#5-local-checks) for the parts you changed. Use the
   [docs index](docs/README.md) to find descriptions, examples and commands
   affected by the change and update them in the same PR.
5. Push to your fork (`git push -u origin HEAD`) and open a PR against
   `tedgershon/Pheme:main`. Fill in the [PR template](.github/PULL_REQUEST_TEMPLATE.md)
   and include `Closes #<number>` when completing an issue. A maintainer reviews
   the change and handles the squash merge once required CI passes.

### Agent workflows

Start either client at the repository root. Use an independent session for
review. The examples use issue 301 and PR 302. Omit the issue number on a
PR command when the PR identifies it unambiguously.

| Task | Claude Code | Codex CLI or IDE |
| --- | --- | --- |
| [Implement an assigned issue](.agents/skills/implement/SKILL.md) and stop after opening one PR | `/implement 301` | `$implement 301` |
| [Review the full PR](.agents/skills/review-pr/SKILL.md) | `/review-pr 302` | `$review-pr 302` |
| [Evaluate findings and push corrections](.agents/skills/revise/SKILL.md) to that PR | `/revise 302` | `$revise 302` |
| [Recheck corrections](.agents/skills/re-review/SKILL.md) since the previous review | `/re-review 302` | `$re-review 302` |

The last three commands exchange [ordinary PR comments](.agents/skills/review-pr/references/handoffs.md).
Each retrieves the relevant reports and commit IDs. If the clients use
different GitHub accounts, identify the other authorized login explicitly.
Repeat `revise` and `re-review` as needed. A recommendation applies only
to the reviewed commit. The maintainer authorizes merges.

For a chat-only report append `--private` to any PR command and supply any
private prior reports in the session or as local files. Private revision
still pushes fixes to the PR. These commands never merge or poll CI.

## 2. Branch naming

| Prefix | Area | Example |
| --- | --- | --- |
| `backend/` | API, betting engine, resolution, auth | `backend/settlement` |
| `frontend/` | Pages, components, client state | `frontend/market-card` |
| `infra/` | CI, migrations, deployment | `infra/migration-bootstrap` |
| `docs/` | Development documentation | `docs/resolution-flow` |
| `fix/` | Bug fixes | `fix/claim-validation` |
| `chore/` | Dependencies and tooling | `chore/update-dependencies` |

## 3. Issue lifecycle

Use area labels (`backend`, `frontend`, `infra`, `documentation`) and status
labels (`ready`, `blocked`, `in-progress`). Maintainers apply `ready` once
they accept the scope, the issue has actionable acceptance criteria, and its
prerequisites are complete. Use `blocked` for an open prerequisite and link
its issue number. On a claim, the maintainer assigns the contributor and
replaces `ready` with `in-progress`.

Prefix major architecture proposals with `[EXTENSION]`. Check existing issues
before adding a proposal; add missing design detail to the existing issue when
it already covers the work. Keep issue references current when docs move.

## 4. Rules (enforced in review)

1. Preserve the dual-track resolution process: creator proposals with a dispute
   window, or community voting, with admin adjudication for escalated markets.
   Do not bypass it with direct edits to settled outcomes.
2. Balance changes and their ledger entries belong in the transactional database
   engine. Do not add ad hoc application writes to balances.
3. Keep client state consistent through existing query keys and invalidators.
   Redis/WebSocket delivery is proposed in [#30](https://github.com/tedgershon/Pheme/issues/30)
   and is not a current dependency.
4. Virtual currency is never purchasable, saleable or cashable, in code or copy.
5. Update [AUTHZ_MATRIX.md](docs/AUTHZ_MATRIX.md) when routes or permissions change.
   UI visibility does not replace server authorization. Treat the matrix as the
   intended policy; its linked issues identify known implementation gaps.
6. Never reset the hosted Supabase project. Do not run `supabase db reset
   --linked`, or `db reset --db-url` against any hosted database; resets are
   for local Docker and the `pheme-migrations` harness only. Before every
   `supabase db push --linked`, run `supabase db push --linked --dry-run` and
   confirm the linked project ref and that only the expected new versions are
   listed. See [HOSTED_DEVELOPMENT.md](docs/HOSTED_DEVELOPMENT.md#connect-and-migrate).
   [.claude/settings.json](.claude/settings.json) blocks the reset for Claude
   Code agents and requires a prompt before any push.

**Review comments.** Start with no comment. Review the comments that the
current change introduces, edits or makes inaccurate in production code, tests,
scripts and SQL. Leave unrelated files and already-merged migrations alone. Keep
a comment only when deleting it would leave a maintainer guessing why a
reasonable-looking change would be wrong.

- **Delete** a comment that restates an operation, labels an obvious block,
  repeats a test name or narrates each step. It needs no replacement, and
  deleting it is not a reason to add a test.
- **Rename or simplify** instead of decoding an unclear name or tangled
  condition in a comment. Do not extract a one-use abstraction just to remove a
  sentence.
- **Move history to the issue or PR:** ticket numbers, implementation diary,
  reviewer conversation and temporary debugging observations. Durable
  operational instructions belong in the relevant existing guide.
- **Keep the reason** for an external limitation, surprising ordering
  constraint, tradeoff or failure that the code cannot express. Write the
  shortest explanation that still makes sense after the code moves, as in the
  note beside the request queue in `frontend/src/lib/query/optimistic.ts` about
  when its count changes relative to `onSettled`.
- **Preserve** required notices, shebangs, type-test directives such as the
  `@ts-expect-error` lines in `frontend/src/features/profile/profile-save-cache.test.ts`,
  meaningful public API documentation and scoped lint suppressions. Say
  narrowly why a suppression is needed, as the `biome-ignore
  lint/correctness/noEmptyPattern` directives in `frontend/e2e/fixtures.ts` do
  for Playwright's empty destructuring pattern.
- When a comment states what must always be true, confirm the contract against
  the issue, docs or the code that consumes it, then look for an existing check.
  If one covers it, delete the wording. Otherwise enforce it with the cheapest
  suitable mechanism: a shared definition or type for an invalid state,
  validation for untrusted data, or a focused regression or parity check for
  behavior across a boundary, as `backend/tests/test_market_limit_parity.py` does
  for the market limits. Use lint only for a recurring pattern that tooling can
  distinguish reliably. Never add a test only to replace prose. If enforcing a
  still-valid warning is outside the change, keep it and record the open
  question in the issue or PR. An unverified or ambiguous comment does not
  establish a new requirement on its own.
- Keep task-specific corrections and rationale on the issue or PR. Promote one
  to repository policy only after a maintainer confirms its scope, with an
  example that should fail and a nearby valid change that should pass. Apply the
  same standard to proposed lint rules.

## 5. Local checks

[Local development and verification](docs/LOCAL_DEVELOPMENT.md) sets up a
fresh clone, says which checks need Docker and pairs each start with its stop.

From `backend/`, with the repository-root virtual environment from the
[backend setup](backend/README.md#setup) active (`requirements-dev.txt`, as CI
installs it):

```sh
ruff check .
pytest
```

From `frontend/`:

```sh
pnpm lint
pnpm check:server-only
pnpm exec tsc --noEmit
pnpm test
pnpm build
pnpm check:server-boundary
```

With Docker running, from the repository root:

```sh
npm run test:e2e -- e2e/<folder>/   # docs/LOCAL_DEVELOPMENT.md, Live browser tests
npm run test:db                     # docs/LOCAL_DEVELOPMENT.md, SQL verification
```

Use `pnpm format` for frontend formatting (Biome). For documentation-only
changes, verify links, source claims and `git diff --check`; no runtime test
additions are needed.

Shared code that must run only on the server belongs under
`frontend/src/lib/server/` and starts with `import "server-only"`. The
[server-only boundary](frontend/README.md#server-only-boundary) describes
`pnpm check:server-only` and `pnpm check:server-boundary`.

Before adding a test, ask: **What regression would this new test catch that
the existing suite would miss?** If the answer is a rule that a function
computes, extend the unit test beside it. The page boundaries and pin
distances of the leaderboard are cases in
`frontend/src/features/leaderboard/points-page.test.ts`, so a new boundary is
one more case there. Use Playwright for what only a browser does: navigation, focus,
keyboard and touch input, state kept across pages, and what the user sees, as
in `frontend/e2e/leaderboard/pagination.spec.ts`. When you merge or remove a
test, name the check that still covers its regression. Do not remove a test
that section 6 requires (matrix cells, error messages, no-leak checks) because
another one looks similar.

For changes to `scripts/start-dev.sh`, `scripts/stop-dev.sh` or
`scripts/dev-lib.sh`, run `bash scripts/test-dev-scripts.sh` from the repository
root (Linux, macOS or WSL). It uses dummy listeners and a temporary checkout.

For changes to `scripts/commands.py` or `scripts/commands.mjs`, which implement
the root `npm run` commands, run `python scripts/test_commands.py` from the
repository root. It needs Node.js and uses fake Docker and Supabase commands.
With frontend dependencies installed it also checks Next.js environment
loading and Playwright reporting against temporary fixtures.

For changes to `scripts/diagnostics.py`, which implements `npm run doctor` and
`npm run docker:status`, run `python scripts/test_diagnostics.py` from the
repository root. It uses a fake Docker and temporary checkouts.

For changes to `scripts/configure_local_env.py`, `scripts/configure_hosted_env.py`,
`scripts/app_env.py` or `scripts/env_status.py`, run
`python scripts/test_configure_env.py` from the repository root. It uses
temporary checkouts, fake Supabase CLI output and dummy credentials.

For changes to the stack ownership scripts in `scripts/db/`, run
`python scripts/db/test_stack_lock.py`
from the repository root with Docker running and `npm ci` complete. The tests
use disposable project names, the pinned Supabase CLI for a read-only target
check and disposable `bash:5` containers for interrupted Docker exec and stop
commands.
On Windows, set `PHEME_TEST_WSL_DISTRO` to a WSL distribution name to
also exercise Windows and WSL on the same Docker Desktop engine.
The frontend's `pnpm test` covers Playwright startup and worker ownership.
For changes to browser-side ownership (`frontend/e2e/support/`,
`frontend/playwright.config.mts`), also run
`PHEME_TEST_BROWSER_OWNERSHIP=1 pnpm exec vitest run src/__tests__/stack-lock.browser.test.ts`
from `frontend/` with Docker running and Playwright's Chromium installed. It
drives real Chromium pages against disposable loopback services and Docker
claims. For changes to `scripts/db/verify_stack.py`, which starts and stops a
checkout's disposable verification project, run
`python scripts/db/test_verify_stack.py`; it needs no Docker.

For database migration or SQL test changes, start Docker and run
`npm run test:db` from the repository root. For changes to that harness, also run
`python scripts/db/test_sql_harness.py`, which needs no Docker.
See [MIGRATIONS.md](docs/MIGRATIONS.md) for how SQL tests are found, the
disposable project and cleanup.

For changes to binary settlement (its SQL functions' guards, locks or writes)
or to the lifecycle dispatcher in `backend/services/market_state_machine.py`,
also run `python scripts/formal/check_settlement.py` from the repository root.
It needs only Python and takes about a minute. The
[verify-settlement skill](.agents/skills/verify-settlement/SKILL.md) lists the
covered code and how to read a failure.

Edit verification skills in `.agents/skills/`, where Codex discovers them.
Claude Code looks only in `.claude/skills/`, so each skill has a small
`SKILL.md` there that points to the shared one. Use regular files, not symlinks,
which Windows checkouts often turn into text files. When you add a skill or
change its `name` or `description`, copy the frontmatter to its `.claude/skills/`
file; `python scripts/test_skill_upkeep.py` fails if the two differ.

Before opening a PR, run `python scripts/skill_upkeep.py check` and
`python scripts/skill_upkeep.py changes --base origin/main` from the
repository root. They need only Git; in a fork clone, use `upstream/main`.
`check` fails when the change moves, deletes or replaces a file, function or
migration that a verification skill cites, or stops tracking a settlement
function without retiring it. `changes` lists the skill files
and settlement properties the change affects; follow that skill's `UPKEEP.md`
for each one. For changes to `scripts/skill_upkeep.py`, run
`python scripts/test_skill_upkeep.py`, which builds temporary Git histories.

## 6. CI

[ci.yml](.github/workflows/ci.yml) runs backend Ruff and pytest, plus frontend
Biome, the server-only marker check, TypeScript, Vitest, the Next.js build and
the server-only build-boundary check on PRs and pushes to `main`.
A separate job runs `scripts/test-dev-scripts.sh` for the dev start/stop scripts,
and another runs `scripts/test_configure_env.py` for the environment switch scripts.
It also runs the migration harness's safeguard tests, the stack-claim tests and
the fresh-database checks in disposable Supabase, which replay the settlement
model's trace in PostgreSQL. A settlement-model job runs
`scripts/formal/check_settlement.py` and its tests. A verification-skills job
runs `scripts/skill_upkeep.py check` and its tests, and on PRs adds the
`changes` report to the job summary.
The database and browser jobs pull Supabase images from `ghcr.io` because
Public ECR has rejected pulls from GitHub-hosted runners with `Data limit exceeded`.
Keep `backend/requirements.txt` and `frontend/pnpm-lock.yaml` consistent with
dependency changes. Backend requirements are installed directly; frontend CI
uses `pnpm install --frozen-lockfile`.

On PRs to `main`, the database job first fails any change to a migration that
is already merged
([local command](docs/MIGRATIONS.md#immutable-migrations)).
`pytest` also fails when the generated error table in
[OBSERVABILITY.md](docs/OBSERVABILITY.md#user-facing-messages) is stale.

A new revision of a PR cancels the CI run still in progress for that PR. Runs
for other PRs, pushes to `main` and manual runs are left alone. Re-running an
older run of a PR counts as a newer run, so it cancels the latest revision's
run; re-run only the latest one.

`pytest` includes the matrix-driven endpoint tests: every cell of
[AUTHZ_MATRIX.md](docs/AUTHZ_MATRIX.md) section 7 is a test in
`backend/tests/_matrix_cells.py`, and `test_route_coverage.py` fails when a
mounted `/api` route has no cell. Add the matrix row and the cell together when
you add or change a route. CI uploads the JUnit report (`backend-pytest-report`)
so a failing cell is named by method, path and role. These tests use an
in-memory database that emulates stored-function preconditions; SQL behavior
stays in the disposable-database suite above.

The `e2e` job starts a disposable local Supabase stack, points the backend
and a production frontend build at it, and runs the Playwright suite in
`frontend/e2e/`. Before the suite, it runs the browser stack-claim tests. On
failure it uploads `playwright-report` (HTML report, traces and server logs).
It includes the page-gating tests generated from
[AUTHZ_MATRIX.md](docs/AUTHZ_MATRIX.md) section 5. As with the API matrix, add
a section 5 row and its `describePage()` call together; a coverage test fails
otherwise (see [frontend/e2e/README.md](frontend/e2e/README.md)). The control
tests cover section 6 the same way: add a 6a–6c row and its
`describeControl()` call together. The error-message tests in
`frontend/e2e/error-toasts/` and `frontend/e2e/hygiene/` check what users see
when an action fails and that no token, other account's Andrew ID or raw error
text reaches the page. Add a test there when you add an `ErrorCode` a user can
reach, and give any new inline error message `role="alert"`.
[Optional Schemathesis checks](backend/README.md#run-schemathesis-locally) run
after backend pytest when enabled in GitHub Actions.

## 7. Commit, PR and squash-merge format

Everything needed is in this section and the
[PR template](.github/PULL_REQUEST_TEMPLATE.md); you do not need to look up
past PRs.

**Branch commits.** Write each message as a single imperative subject line in
sentence case, with no trailing period, for example
`Move admin resolution to guarded admin route`. A `fix:` or `docs:` prefix is
optional. Put details in the PR description, not in commit bodies: these
subjects become the squash body.

**PR title.** Write an imperative summary of the whole change. If the issue
title starts with a legacy feature number (`13.9-gap-b3-...`), append it in
parentheses: `Move admin resolution route under admin API (13.9)`. Otherwise
add no suffix. Do not put the issue number in the title; GitHub appends the PR
number on merge.

**PR description.** Fill in the
[PR template](.github/PULL_REQUEST_TEMPLATE.md), which sets the sections, their
order and the checklist. GitHub pre-fills it in the web UI. With `gh pr create`,
copy it into a body file, fill in each section, delete the guidance comments and
pass `--body-file`.

## 8. Maintainer review and merge

Reserve write access for trusted reviewers and maintainers. Review outside
PRs before merging. Keep the database, backend, frontend and browser checks
required on `main` and use squash merges.

With two or more active maintainers who can review, require one approving
review in the `main` ruleset and dismiss stale approvals when new commits are
pushed. This applies to maintainer-authored PRs too. With a sole active
maintainer, set required approvals to zero. The maintainer reviews every
outside PR and may merge their own PRs once required CI passes.

**Squash merge.** Use the PR title plus ` (#<pr>)` as the subject. The extended
description is one `* <commit subject>` bullet per branch commit, in order,
separated by blank lines. For example:

```text
Move admin resolution route under admin API (13.9) (#56)

* Move admin resolution to guarded admin route

* Document relocated admin resolution authorization
```

GitHub's default squash text includes full commit bodies and trailers. Trim it
to the subject bullets before merging.
