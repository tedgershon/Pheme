# Development documentation

| Document | Purpose |
| --- | --- |
| [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) | Start here: fresh-clone setup, choosing checks, Docker projects and teardown |
| [HOSTED_DEVELOPMENT.md](HOSTED_DEVELOPMENT.md) | Hosted Supabase with local app servers, independent Google OAuth and release transition |
| [PROJECT_SPECS.md](PROJECT_SPECS.md) | Product rules, implemented workflows and architecture |
| [MARKET_LIFECYCLE.md](MARKET_LIFECYCLE.md) | Market status decision tree and where each status appears for admins |
| [AUTHZ_MATRIX.md](AUTHZ_MATRIX.md) | Intended page, control and API authorization policy |
| [DATA_MODEL.md](DATA_MODEL.md) | Persistent entities, relationships and database invariants |
| [MIGRATIONS.md](MIGRATIONS.md) | SQL layout, setup limitations and change procedure |
| [OBSERVABILITY.md](OBSERVABILITY.md) | Error handling, logging and Sentry configuration |
| [REACT_EFFECTS.md](REACT_EFFECTS.md) | React state ownership, external synchronization and effect review |

Use [GitHub Issues](https://github.com/tedgershon/Pheme/issues) for feature
designs, implementation steps and acceptance criteria. A documented policy is
not proof that every route enforces it: known gaps are linked to issues.
SQL files describe repository schema history, not the state of a deployed
database. Update the relevant docs alongside behavior changes.

For local setup and checks, start with
[local development and verification](LOCAL_DEVELOPMENT.md). The
[backend guide](../backend/README.md), [frontend guide](../frontend/README.md)
and [contribution workflow](../CONTRIBUTING.md) add area-specific detail.
