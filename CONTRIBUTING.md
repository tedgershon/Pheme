# Contributing to Pheme

Work is tracked in [GitHub Issues](https://github.com/tedgershon/Pheme/issues).
Keep durable behavior and operational documentation in [docs/](docs/README.md).
Feature proposals, implementation plans and acceptance criteria belong in issues.

By submitting a contribution, you agree to license it under the
[GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`).

## 1. Workflow

1. **Claim an issue.** Browse [unassigned issues with no open dependencies](https://github.com/tedgershon/Pheme/issues?q=is%3Aissue+is%3Aopen+label%3Aready+no%3Aassignee+-is%3Ablocked+-label%3Ain-progress).
   Check [eligibility](#3-issue-lifecycle) before commenting to claim it.
   For new work, open an issue to agree on scope.
   Typos and small documentation fixes can go straight to a pull request (PR).
2. **Create a branch.** Fork `tedgershon/Pheme` and clone your fork (`origin`).
   Add `upstream` once. Follow the [branch naming conventions](#2-branch-naming)
   and branch from the latest `upstream/main`.

   ```sh
   git remote add upstream https://github.com/tedgershon/Pheme.git
   git fetch upstream
   git switch -c docs/local-setup upstream/main
   ```

   In a direct project clone, fetch `origin` and branch from `origin/main`.
3. **Set up your checkout.** Follow the [local development guide](docs/LOCAL_DEVELOPMENT.md)
   and the [review rules](#4-rules-enforced-in-review). Maintainers manage
   hosted credentials, migrations and deployments.
4. **Verify your changes.** Run the applicable [local checks](#5-local-checks)
   and review the [required coverage](#required-coverage). Use the
   [docs index](docs/README.md) to find affected descriptions, examples and
   commands. Update them in the same PR.
5. **Open a pull request.** Push to your fork (`git push -u origin HEAD`)
   and target `tedgershon/Pheme:main`. Follow the [commit and PR format](#7-commit-pr-and-squash-merge-format)
   and include `Closes #<number>` when completing an issue.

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

### Filing an issue

Search existing issues before proposing work. Add missing design details to
an existing issue when it covers the work. Prefix major architecture proposals
with `[EXTENSION]`. Include actionable acceptance criteria and list any
prerequisite issues or external blockers. Keep references current when docs move.

### Maintainer triage

Maintainers apply area labels (`backend`, `frontend`, `infra`, `documentation`)
and record prerequisites under **Relationships → Mark as blocked by**.
Mentioning an issue in the body alone does not create a dependency.
[Setting dependencies](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-issue-dependencies)
requires at least triage access. Use `--blocked-by` with `gh issue create`
or add a prerequisite to an existing issue with
`gh issue edit <number> --repo tedgershon/Pheme --add-blocked-by <prerequisite>`.

- **`ready` means approved.** Apply it once the scope and acceptance criteria
  are approved, even with open prerequisites. Use GitHub dependencies in
  place of the `blocked` label.
- **GitHub tracks open prerequisites.** The contributor search excludes
  issues with any open prerequisite. Closing the last one clears that
  exclusion. Reopening one restores it.
- **Exceptions need review.** If a prerequisite closes as **not planned**,
  confirm in a comment whether work can proceed. Withhold or remove `ready`
  while that decision is pending or an external blocker has no tracking
  issue. Record what is missing and restore `ready` once resolved.

### Claiming and completing work

Claim only open, unassigned issues labeled `ready`. Skip issues marked
`in-progress` or waiting on a prerequisite. Check the issue and recent
comments for unresolved blockers or an active claim before commenting to claim it.

On a claim, a maintainer assigns the contributor and replaces `ready` with
`in-progress`. If work is abandoned, the maintainer releases the claim in a comment,
clears the assignment and `in-progress`, and restores `ready` if the task
still meets the triage criteria.

Include `Closes #<number>` in the PR that completes the issue so merging
into `main` closes it and updates dependent searches.

## 4. Rules (enforced in review)

1. **Market resolution.** Preserve dual-track resolution through creator
   proposals with a dispute window or community voting. Admins adjudicate
   escalated markets. Never edit settled outcomes directly.
2. **Balances and ledger entries.** Use the transactional database engine for
   both. Never write balances directly from application code.
3. **Client state.** Use the existing query keys and invalidators.
   Redis/WebSocket delivery is proposed in [#30](https://github.com/tedgershon/Pheme/issues/30)
   and is not a current dependency.
4. **Virtual currency.** Never make it purchasable, saleable or cashable in
   code or copy.
5. **Authorization.** Enforce permissions on the server even when the UI hides
   an action. Update [AUTHZ_MATRIX.md](docs/AUTHZ_MATRIX.md) when routes or
   permissions change. The matrix defines intended policy. Linked issues
   identify known implementation gaps.
6. **Database safety.** Never reset a hosted database. Never run
   `supabase db reset --linked` or point `supabase db reset --db-url` at a
   hosted database. Only reset local Docker projects or the `pheme-migrations`
   harness. Before every `supabase db push --linked`, run
   `supabase db push --linked --dry-run`. Confirm the linked project ref and
   check that only expected new versions appear. See the
   [hosted migration procedure](docs/HOSTED_DEVELOPMENT.md#connect-and-migrate).
   [.claude/settings.json](.claude/settings.json) blocks both reset flags
   in Claude Code and prompts before database pushes.

### Review comments

Start with no comment. Review comments the change adds, edits or makes
inaccurate in production code, tests, scripts and SQL. Leave unrelated files
and already-merged migrations alone.

#### When to keep or remove a comment

Would deleting the comment leave a maintainer guessing why a reasonable-looking
change would be wrong?

- **Delete narration.** Remove obvious block labels, repeated test names and
  step-by-step descriptions without replacing them.
- **Rename or simplify** unclear names and tangled conditions. Avoid creating
  a one-use abstraction just to remove a sentence.
- **Move history to the issue or PR.** Keep ticket numbers, development notes,
  reviewer conversations and debugging observations there. Put durable
  operational instructions in the relevant guide.
- **Keep the reason** for a limitation, ordering constraint, tradeoff or
  failure the code cannot express. Keep it brief and clear if the code moves.
  The queue comment in `frontend/src/lib/query/optimistic.ts` explains why
  the count changes before `onSettled`.
- **Preserve notices, shebangs, public API documentation and directives.**
  Keep type tests such as `@ts-expect-error` in
  `frontend/src/features/profile/profile-save-cache.test.ts`. Keep lint
  suppressions scoped and explain why each is needed, as `frontend/e2e/fixtures.ts`
  does for `biome-ignore lint/correctness/noEmptyPattern` and Playwright's
  empty destructuring pattern.

#### When to enforce a documented rule

1. Confirm the rule against the issue, docs or consuming code. An ambiguous
   or unverified comment alone cannot establish a requirement.
2. Look for an existing check. If it covers the rule, delete the redundant
   wording. Never add a test solely to replace prose.
3. Otherwise, use the simplest suitable check. Use a shared definition or
   type to prevent invalid states, validate untrusted data, or check behavior
   across a boundary with a focused regression or parity test. See
   `backend/tests/test_market_limit_parity.py` for a market limits example.
4. If enforcement is outside the change, keep the valid warning and record
   the open question in the issue or PR.

#### When to introduce repository-wide policy

Keep task-specific corrections and rationale on the issue or PR. Promote a
rule only after a maintainer confirms its scope with an example that should
fail and a similar valid change that should pass. Apply the same standard
to lint rules, and use lint only for recurring patterns tooling can reliably
distinguish.

## 5. Local checks

**Before every PR**, run the [verification skill upkeep checks](#verification-skill-upkeep).
Check for [additional tests by file](#additional-checks-by-changed-file),
[stack ownership](#stack-ownership-checks) and [settlement](#settlement-verification).

### Standard checks

Use [Choose a check](docs/LOCAL_DEVELOPMENT.md#choose-a-check) to select
all applicable commands. The guide covers setup, working directories and cleanup.

- **Docs only.** Run `git diff --check`, open each changed link and verify
  claims against the source. No new runtime tests are needed.
- **Backend or frontend.** Run the relevant [fast checks and build](docs/LOCAL_DEVELOPMENT.md#fast-checks).
  Use the root `.venv` with [backend development dependencies](backend/README.md#setup).
  Format frontend code with `pnpm format`.
- **Server-only code.** Put shared modules in `frontend/src/lib/server/` and
  start them with `import "server-only"`. See the [server-only boundary](frontend/README.md#server-only-boundary)
  for `pnpm check:server-only` and `pnpm check:server-boundary`.
- **Browser and SQL tests.** Start Docker. From the root, run
  `npm run test:e2e -- e2e/<folder>/` for [user-visible changes](docs/LOCAL_DEVELOPMENT.md#live-browser-tests)
  or `npm run test:db` for [migrations and SQL tests](docs/MIGRATIONS.md#reproducible-verification).

### Choosing the right test

**What regression would this new test catch that the existing suite would miss?**

- **Computed rules.** Extend the unit test beside the function. A new
  leaderboard page boundary or pin distance belongs in
  `frontend/src/features/leaderboard/points-page.test.ts`.
- **Browser behavior.** Use Playwright for navigation, focus, keyboard and
  touch input, state across pages and visible results. See
  `frontend/e2e/leaderboard/pagination.spec.ts`.
- **Merging or removing tests.** Name the check that still catches the
  regression. Preserve [required coverage](#required-coverage) for matrix
  cells, error messages and data leaks even when tests look similar.

### Additional checks by changed file

Run every matching command from the repository root.

| Changed files | Also run | Requirements |
| --- | --- | --- |
| `scripts/start-dev.sh`, `scripts/stop-dev.sh`, `scripts/dev-lib.sh` | `bash scripts/test-dev-scripts.sh` | Linux, macOS or WSL |
| `scripts/commands.py`, `scripts/commands.mjs` | `python scripts/test_commands.py` | Node.js. Install frontend dependencies for Next.js and Playwright checks. |
| `scripts/diagnostics.py` | `python scripts/test_diagnostics.py` | No Docker |
| `scripts/configure_local_env.py`, `scripts/configure_hosted_env.py`, `scripts/app_env.py`, `scripts/env_status.py` | `python scripts/test_configure_env.py` | No Docker |
| `scripts/db/verify_stack.py` | `python scripts/db/test_verify_stack.py` | No Docker |
| SQL harness (`scripts/db/test_migrations.py`) | `python scripts/db/test_sql_harness.py` | Only `npm run test:db` needs Docker. Run both. |
| `scripts/skill_upkeep.py` | `python scripts/test_skill_upkeep.py` | Git |

### Stack ownership checks

Start Docker for the [ownership tests](docs/LOCAL_DEVELOPMENT.md#docker-ownership-tests).
They use disposable containers. The guide includes PowerShell commands.

- **Stack claims in `scripts/db/`.** After `npm ci`, run
  `python scripts/db/test_stack_lock.py` from the root. On Windows, set
  `PHEME_TEST_WSL_DISTRO` to a WSL distribution name to also exercise
  Windows and WSL on the same Docker Desktop engine.
- **Browser ownership in `frontend/e2e/support/` or `frontend/playwright.config.mts`.**
  From `frontend/`, run `pnpm test` for Playwright startup and worker ownership.
  With Playwright Chromium installed, also run the browser check below
  (Linux, macOS or WSL).

  ```sh
  PHEME_TEST_BROWSER_OWNERSHIP=1 pnpm exec vitest run src/__tests__/stack-lock.browser.test.ts
  ```

### Settlement verification

Changes to binary settlement SQL guards, locks or writes, or to the lifecycle
dispatcher in `backend/services/market_state_machine.py`, require both checks
from the repository root.

1. Run `python scripts/formal/check_settlement.py` to check the model.
   It needs only Python.
2. Run `npm run test:db` with Docker to replay a settlement in PostgreSQL.

The [verify-settlement skill](.agents/skills/verify-settlement/SKILL.md)
lists the covered functions and explains failures.

### Verification skill upkeep

**Before every PR**, run both commands from the root with Python and Git.
Use `upstream/main` in place of `origin/main` in a fork clone.

```sh
python scripts/skill_upkeep.py check
python scripts/skill_upkeep.py changes --base origin/main
```

- `check` flags moved, deleted or replaced files, functions and migrations
  cited by a verification skill. It also catches settlement functions that
  stop being tracked without being retired.
- `changes` lists affected skill files and settlement properties. For each
  result, follow the corresponding `UPKEEP.md` for
  [verify-pheme](.agents/skills/verify-pheme/UPKEEP.md) or
  [verify-settlement](.agents/skills/verify-settlement/UPKEEP.md).

**Editing a skill.** Edit the shared `SKILL.md` in `.agents/skills/` for Codex.
Keep a regular `SKILL.md` file in `.claude/skills/` pointing to it for Claude
Code. Avoid symlinks because Windows checkouts can turn them into text files.
When adding a skill or changing its `name` or `description`, copy the frontmatter
to the Claude Code file. `python scripts/test_skill_upkeep.py` checks that
the two match.

## 6. CI

### What runs

[ci.yml](.github/workflows/ci.yml) runs on PRs targeting `main` or `backend/**`,
pushes to `main` and manual dispatches.

| Job | Job ID | Checks |
| --- | --- | --- |
| Backend (Python) | `backend` | Ruff, pytest, API authorization and the generated error table |
| Frontend (Next.js) | `frontend` | Biome, server-only markers, TypeScript, Vitest, Next.js build and server-only build boundary |
| Database (fresh bootstrap) | `database` | Migration safeguards, stack ownership, root commands, diagnostics, fresh Supabase bootstrap and settlement replay in PostgreSQL |
| Browser (Playwright) | `e2e` | Browser stack claims, then Playwright in `frontend/e2e/` against the backend, a production frontend build and disposable Supabase |
| Dev server scripts | `dev-scripts` | Startup, shutdown and cleanup |
| Environment config | `env-scripts` | Target switching and contact delivery settings |
| Verify settlement model | `settlement-model` | Checker tests, settlement properties, broken variants and replay trace |
| Verification skill integrity | `verification-skills` | Upkeep tests and reference checks. The PR job summary lists affected files and properties. |
| API contract (Schemathesis, optional) | `schemathesis` | [OpenAPI and anonymous access checks](backend/README.md#run-schemathesis-locally) after the backend job |

### Required coverage

Update [AUTHZ_MATRIX.md](docs/AUTHZ_MATRIX.md) and its tests together.
See the [browser test guide](frontend/e2e/README.md) for page, control and
error coverage.

| Change | Required update |
| --- | --- |
| API route or permissions | Update the [section 7 row](docs/AUTHZ_MATRIX.md#7-api-endpoint-matrix) and matching cells in `backend/tests/_matrix_cells.py`. |
| Page access | Pair the [section 5 row](docs/AUTHZ_MATRIX.md#5-page-matrix) with its `describePage()` call. |
| Control access | Pair the [section 6a–6c row](docs/AUTHZ_MATRIX.md#6-ui-control-matrix) with its `describeControl()` call. |
| New user-reachable `ErrorCode` | Test the visible failure message in `frontend/e2e/error-toasts/` and cover any new leak risk in `frontend/e2e/hygiene/`. |
| New inline error message | Give the message `role="alert"`. |

- **Data leaks.** Never expose a session token, another account's Andrew ID
  or raw error text on the page.
- **API coverage.** `backend/tests/test_route_coverage.py` checks mounted
  `/api` routes for missing cells. Matrix tests emulate stored-function
  preconditions in memory. Verify SQL behavior in the disposable database.

### Investigating failures

- **API tests.** Download the `backend-pytest-report` JUnit artifact. It
  identifies failed matrix cells by method, path and role.
- **Browser tests.** Download `playwright-report` for the HTML report,
  traces and server logs.
- **Merged migration changed.** PRs to `main` fail the
  [immutability check](docs/MIGRATIONS.md#immutable-migrations).
  Restore the merged file and put the change in a new migration.
- **Stale error table.** From `backend/`, run `python tests/_error_table.py`
  to regenerate the [user-facing messages](docs/OBSERVABILITY.md#user-facing-messages)
  checked by pytest.
- **Dependency installs.** Keep `backend/requirements.txt` and
  `frontend/pnpm-lock.yaml` current. CI installs Python requirements directly
  and runs `pnpm install --frozen-lockfile` for the frontend.
- **Canceled runs.** Rerun only the latest revision. Starting any run for
  the same PR, even a rerun of an older revision, cancels the active run.
  Other PRs, pushes to `main` and manual runs are independent.

## 7. Commit, PR and squash-merge format

### Branch commits

Use one commit for a small fix. Split larger changes into logical commits
that each leave the codebase valid.

Write a single imperative subject in sentence case without a trailing period,
such as `Move admin resolution to guarded admin route`. A `fix:` or `docs:`
prefix is optional. Leave commit bodies empty and put details in the PR
description. Commit subjects become the [squash body](#squash-format).

### PR title

Write an imperative summary of the whole change. Omit the issue number.
GitHub appends the PR number on merge.

### PR description

Fill in the [PR template](.github/PULL_REQUEST_TEMPLATE.md). Keep the section
order and checklist, then delete the guidance comments. GitHub pre-fills the
template in the web UI. With `gh pr create`, copy the template into a file,
fill it in and pass it with `--body-file`.

## 8. Maintainer review and merge

Maintainers review outside contributions and squash-merge PRs into `main`
once the required database, backend, frontend and browser checks pass.

### Squash format

Use the PR title plus ` (#<pr>)` as the subject. Write one `* <commit subject>`
bullet per branch commit in order, with blank lines between bullets.

```text
Move admin resolution route under admin API (#56)

* Move admin resolution to guarded admin route

* Document relocated admin resolution authorization
```

Trim GitHub's default squash description to the subject bullets. Remove
commit bodies and trailers.
