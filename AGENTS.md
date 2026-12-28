# Agents / new contributors, start here

- **Development documentation:** [docs/](docs/README.md) (AUTHZ_MATRIX, DATA_MODEL, MARKET_LIFECYCLE, MIGRATIONS, PROJECT_SPECS, OBSERVABILITY).
- **Setup, check selection and teardown:**
  [local development and verification](docs/LOCAL_DEVELOPMENT.md).
- **Design plans and work queue:** [GitHub Issues](https://github.com/tedgershon/Pheme/issues), filtered by label.
- **Frontend module placement:** code that must never run in the browser goes
  under `frontend/src/lib/server/` with `import "server-only"`; see the
  [server-only boundary](frontend/README.md#server-only-boundary). Keep this
  rule in force when moving modules into feature folders.
- **Verifying a change:** the [verify-pheme skill](.agents/skills/verify-pheme/SKILL.md)
  picks the smallest convincing check and drives the real app on a disposable
  local stack. Its [feature map](.agents/skills/verify-pheme/features/README.md)
  names each area's source, fixtures and checks.
- **Reporting verification gaps:** Before calling a check blocked, try it
  or confirm the blocker with a diagnostic. From the repository root,
  `npm run doctor` lists missing prerequisites by task. For backend checks,
  use this checkout's root `.venv`. Explain deliberate skips. If the cause
  is unknown, say so. Run the remaining applicable checks.
- **Settlement changes:** the [verify-settlement skill](.agents/skills/verify-settlement/SKILL.md)
  model-checks that a binary market settles once under retries and competing
  requests, and replays one such settlement in PostgreSQL.
- **Keeping both skills current:** `python scripts/skill_upkeep.py changes --base origin/main`
  lists the features and settlement properties a change affects. Follow each
  skill's upkeep procedure ([live](.agents/skills/verify-pheme/UPKEEP.md),
  [settlement](.agents/skills/verify-settlement/UPKEEP.md)) for what it lists.
  Without `--base`, the same command is the catch-up pass since each skill's
  last recorded sync.
- See [CONTRIBUTING.md](CONTRIBUTING.md) for the issue lifecycle. Keep feature
  plans in remote issues and durable contracts in `docs/`. Prefix major
  architecture proposals with `[EXTENSION]`.

## Picking a task (agents)

Search the upstream project even from a fork. Replace `backend` with
`frontend`, `infra` or `documentation` to change areas. An empty result
means there is no candidate in that area. Substitute the candidate's
issue number for `<number>`.

```sh
gh issue list --repo tedgershon/Pheme --search 'is:issue is:open label:ready label:backend no:assignee -is:blocked -label:in-progress'
```

`ready` means a maintainer approved the scope and acceptance criteria.
Search results do not reserve work. Immediately before commenting, recheck
[eligibility](CONTRIBUTING.md#3-issue-lifecycle) with the command below.
Skip issues that are closed, assigned, already claimed, missing `ready` or
marked `in-progress`. Read the acceptance criteria and recent comments.

### Checking prerequisites

```sh
gh issue view <number> --repo tedgershon/Pheme --json state,labels,assignees,body,comments,blockedBy
```

Inspect each entry in `blockedBy.nodes`. Skip the issue if any prerequisite
is `OPEN` or the body or comments identify an unresolved blocker. Closed
dependencies can remain linked. Use `gh issue view <prerequisite-url> --json state,stateReason`
to check how they closed. If a prerequisite was closed as `NOT_PLANNED`,
wait for maintainer confirmation that the work can proceed.

### Parallel work

Run tasks in parallel only when their areas and the files they touch are
disjoint, such as a backend-only task and a frontend-only task.

## Workflow

1. Comment on an eligible issue to claim it. Maintainers assign the contributor
   and replace `ready` with `in-progress`. Typos and small docs fixes can go
   straight to a PR.
2. Branch from the project's latest `main` using `<area>/<slug>`. Use
   `upstream/main` in a fork clone or `origin/main` in a direct project clone.
3. Use one commit for a small fix or split larger changes into logical steps,
   each leaving the codebase valid.
4. Follow the [documentation check in CONTRIBUTING.md](CONTRIBUTING.md#1-workflow)
   before opening the PR.
5. Open a PR using the [PR template](.github/PULL_REQUEST_TEMPLATE.md).
   Include `Closes #<n>` when completing an issue.
6. Follow [section 7](CONTRIBUTING.md#7-commit-pr-and-squash-merge-format) for
   commit and PR formatting and [section 8](CONTRIBUTING.md#8-maintainer-review-and-merge)
   for maintainer reviews, required checks and the squash message.

## Implementation scope and simplicity

- Make the smallest maintainable change that meets the acceptance criteria.
  Reuse existing utilities, types, fixtures and test infrastructure.
- Avoid speculative abstractions, compatibility wrappers with no production
  callers and unrelated defensive hardening.
- Add focused tests for distinct regressions. Test computed rules in unit
  tests and reserve browser tests for behavior that needs a browser. Follow
  [the testing guidance](CONTRIBUTING.md#choosing-the-right-test).
- Run exhaustive checks during development when useful. Commit the cases
  that protect distinct behavior or satisfy explicit coverage requirements.
- Default to writing no comments. Do not copy surrounding comment patterns
  just for consistency. Prefer clear names, types and control flow.
- Before opening a PR, review the full diff and remove anything unnecessary
  while preserving correctness and required coverage. Review every comment
  the change adds or affects, including test narration. Keep useful rationale,
  valid warnings and required directives as described in
  [Review comments](CONTRIBUTING.md#review-comments).
- If a small bug fix adds more than 200 lines, explain why in the PR
  description. This threshold prompts review and imposes no size limit.

## Rules

See CONTRIBUTING.md section 4. The short version: resolution always goes
through the dual-track path, balance changes always go through the
transactional engine, and the virtual currency is never purchasable or
cashable, in code or in copy. Never run `supabase db reset --linked` (or a reset
against any hosted database), and review `supabase db push --linked --dry-run`
before every real push.
