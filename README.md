# Pheme

Pheme is a prediction market for the CMU community. Users propose markets,
trade with free virtual Tartan Coins, and settle outcomes through creator
proposals, community voting and disputes. The currency cannot be purchased,
sold or cashed out.

The application uses Next.js, FastAPI and Supabase (PostgreSQL, Auth and
Storage). Client data uses TanStack Query with mutation invalidation and
limited polling.

## Local development

Install the [prerequisites](docs/LOCAL_DEVELOPMENT.md#set-up-a-fresh-clone),
then run these commands from the repository root to set up the checkout and
see which tasks are ready.

```sh
npm run setup
npm run doctor
```

[Choose a check](docs/LOCAL_DEVELOPMENT.md#choose-a-check) or
[run the app locally](docs/LOCAL_DEVELOPMENT.md#manual-development).
Unit tests, lint, type checks and builds work without Docker. Local development
needs no hosted account. To connect local servers to the hosted Supabase
project, follow the [hosted development guide](docs/HOSTED_DEVELOPMENT.md).

## Agent-driven development

Pheme supports four reusable workflows in Claude Code and Codex
for implementing issues, reviewing pull requests and addressing
review findings.

| Workflow | Claude Code | Codex |
| --- | --- | --- |
| Implement an issue | `/implement` | `$implement` |
| Review a PR | `/review-pr` | `$review-pr` |
| Address review findings | `/revise` | `$revise` |
| Re-review corrections | `/re-review` | `$re-review` |

See [Agent workflows](CONTRIBUTING.md#agent-workflows) for usage
examples and review conventions.

## Development references

- [Contributing](CONTRIBUTING.md) — workflow, conventions and checks
- [Backend](backend/README.md) — API development and testing
- [Frontend](frontend/README.md) — application development and testing
- [Documentation](docs/README.md) — product behavior, architecture and operations
- [Database migrations](docs/MIGRATIONS.md) — bootstrap and upgrades using
  the canonical schema and transactional functions in `supabase/migrations/`.
  Never reset an existing deployment to install migrations.
- [GitHub Issues](https://github.com/tedgershon/Pheme/issues) — planned work and acceptance criteria

## License

Pheme is licensed under the [GNU General Public License, version 3 only](LICENSE)
(`GPL-3.0-only`).
