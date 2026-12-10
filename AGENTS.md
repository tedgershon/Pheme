# Agents / new contributors, start here

- **Development documentation:** [docs/](docs/README.md) (AUTHZ_MATRIX, DATA_MODEL, MARKET_LIFECYCLE, MIGRATIONS, PROJECT_SPECS, OBSERVABILITY).
- **Design plans and work queue:** [GitHub Issues](https://github.com/tedgershon/Pheme/issues), filtered by label.
- See [CONTRIBUTING.md](CONTRIBUTING.md) for the issue lifecycle. Keep feature
  plans in remote issues and durable contracts in `docs/`. Prefix major
  architecture proposals with `[EXTENSION]`.

## Picking a task (agents)

```
gh issue list --state open --label ready --label backend   # or --label frontend
gh issue view <n>                                            # read the body for acceptance criteria
```

A `blocked` label means the issue names another open issue it depends on in
its body; skip those until the blocker closes. Issues with no overlapping
label set (e.g. one `backend`-only and one `frontend`-only) can run in
parallel; anything both touch should not run concurrently.

## Workflow

1. Comment on a ready issue to claim it. Maintainers assign the contributor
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

## Rules

See CONTRIBUTING.md section 4. The short version: resolution always goes
through the dual-track path, balance changes always go through the
transactional engine, and the virtual currency is never purchasable or
cashable, in code or in copy. Never run `supabase db reset --linked` (or a reset
against any hosted database), and review `supabase db push --linked --dry-run`
before every real push.
