# Pheme

Pheme is a prediction market for the CMU community. Users propose markets,
trade with free virtual Tartan Coins, and settle outcomes through creator
proposals, community voting and disputes. The currency cannot be purchased,
sold or cashed out.

The application uses Next.js, FastAPI and Supabase (PostgreSQL, Auth and
Storage). Client data uses TanStack Query with mutation invalidation and
limited polling. Redis and WebSockets are a proposed
[extension](https://github.com/tedgershon/Pheme/issues/30).

## Repository layout

| Path | Purpose |
| --- | --- |
| [backend/](backend/README.md) | FastAPI endpoints, validation and lifecycle coordination |
| [frontend/](frontend/README.md) | Next.js pages, components, authentication and query cache |
| [docs/](docs/README.md) | Product behavior, authorization, data model and operations |
| `supabase/migrations/` | Canonical, versioned SQL schema and transactional functions |
| `scripts/` | Development and maintenance helpers |

## Local development

Start with [local development and verification](docs/LOCAL_DEVELOPMENT.md).
It picks the right check for a change, sets up a fresh clone and says how to
stop what you start. Unit tests, lint, type checks and builds need no Docker,
and nothing local needs a hosted Supabase project. For local app servers
connected to hosted Pheme, use
[the hosted development guide](docs/HOSTED_DEVELOPMENT.md).

Use [MIGRATIONS.md](docs/MIGRATIONS.md) for database bootstrap and upgrades.
Never reset an existing deployment to install these migrations.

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

- [Documentation index](docs/README.md)
- [Contribution workflow and checks](CONTRIBUTING.md)
- [GitHub Issues](https://github.com/tedgershon/Pheme/issues) for planned work and acceptance criteria

## License

Pheme is licensed under the [GNU General Public License, version 3 only](LICENSE)
(`GPL-3.0-only`).
