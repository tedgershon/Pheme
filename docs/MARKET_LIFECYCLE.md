# Market lifecycle

How a market moves through its statuses, and where each status appears in the
admin panel. Source of truth: `backend/services/market_state_machine.py` (timed
transitions) and the resolution functions in `supabase/migrations/`.

Timed transitions are lazy. They run when a market is read through the API,
not on a schedule, so a market can sit past a deadline until someone loads it.

## Decision tree

```mermaid
flowchart TD
    A([Creator submits market]) --> PR[pending_review]
    PR -->|Admin approves| O[open]
    PR -->|Admin denies| D([denied])
    PR -->|close_at passes before review| D

    O -->|close_at passes, or admin backroll closes it| C[closed]

    C -->|Creator proposes YES/NO| PP["pending_resolution<br/>(proposal, 24h dispute window)"]
    C -->|Creator starts community resolution| PC["pending_resolution<br/>(no proposal, 24h community vote)"]
    C -.->|Creator does nothing| C

    PP -->|Window ends with no concern filed| R([resolved: proposed outcome])
    PP -->|A non-creator files the first concern| DS["disputed<br/>(48h neutral vote; more concerns may join)"]

    DS -->|Voting ends: 3+ votes and no tie| R2([resolved: vote winner])
    DS -->|Voting ends: under 3 votes or a tie| AR["admin_review<br/>(shown in Resolve Markets)"]

    PC -->|Window ends: 3+ votes and no tie| R3([resolved: vote winner])
    PC -->|Window ends: under 3 votes or a tie| AR

    AR -->|Admin decides YES / NO on a binary market| R4([resolved: payout])
    AR -->|Admin decides AMBIGUOUS| R5([resolved: every bet refunded])
```

A closed market whose creator never acts stays `closed`. The state machine
has no timeout for it; admins can only send reminders
(`POST /api/admin/markets/resolution-reminders/run`).

## Where each status appears for admins

Admin dashboard panels, in the order a market reaches them:

- **Approve New Markets** (`/admin/review`)
- **Monitor Disputes** (`/admin/disputes`), which is view-only
- **Resolve Markets** (`/admin/resolve`). If an admin created the market,
  another admin must settle it. Binary markets support YES, NO and AMBIGUOUS. For
  multichoice markets the available decision is AMBIGUOUS, which refunds all stakes.
- **Platform Statistics** (`/admin/stats`)
- **Manage User Roles** (`/admin/users`), for super admins only

| Status | Admin panel location | Admin action available |
| --- | --- | --- |
| `pending_review` | Approve New Markets, **Pending Approval** | Approve, edit or deny |
| `denied` | Approve New Markets, **Denied** (latest 50) | None |
| `open` | Approve New Markets, **Approved** (badge: Open) | Backroll panel on the market page |
| `closed` | Approve New Markets, **Approved** (badge: Closed) | Backroll panel on the market page; resolution reminders |
| `pending_resolution` | Approve New Markets, **Approved** (badge: Pending Resolution) | Backroll panel on the market page |
| `disputed` | Monitor Disputes, **Voting**; **Approved** (badge: Disputed) | Read concerns and tallies; vote like any neutral user; backroll |
| `admin_review` (from a dispute) | Resolve Markets (decide here); Monitor Disputes, **Pending Admin**; **Approved** (badge: Pending Admin) | Adjudicate in Resolve Markets under the rules above |
| `admin_review` (from community resolution) | Resolve Markets (no dispute case, so not in Monitor Disputes); **Approved** (badge: Pending Admin) | Adjudicate in Resolve Markets under the rules above |
| `resolved` | Approve New Markets, **Approved** (badge: Resolved) | None (backroll refuses resolved markets) |

Platform Statistics counts markets in every status.

Notes:

- **Review requests:** each admin's notification bell holds a request for every
  `pending_review` market, linking to it in Approve New Markets. When any admin
  approves or denies the market, the request disappears for every admin; the
  decision stays in the Approved or Denied list, and the creator receives the
  outcome notification.
- **Approved list:** this is the approval history, holding the latest 50 approved
  markets whatever has happened since. A badge shows each market's current
  status.
- **Status name:** the Resolve Markets page lists markets in the database status
  `admin_review`.
- **Backroll:** available to admins on the market page for any status except
  `resolved`. It refunds bets placed after a cutoff and, by default, moves the
  market to `closed` with the cutoff as its close time. A market can be
  backrolled once, whether or not that backroll closed it: the market row
  records the result, the page shows it with the action disabled to every
  admin, and repeat requests return `409 MARKET_ALREADY_BACKROLLED`. A failed
  attempt records nothing and can be retried.
- **Dispute voting:** the creator and anyone who bet on the market, including
  refunded bettors, cannot vote. Anyone except the creator can file one
  concern. See [AUTHZ_MATRIX.md](AUTHZ_MATRIX.md).
