# Market lifecycle

How a market moves through its statuses, and where each status appears in the
admin panel. Source of truth: `backend/services/market_state_machine.py` (timed
transitions) and the resolution functions in `supabase/migrations/`.

Timed transitions are lazy. They run when a market is read through the API,
not on a schedule, so a market can sit past a deadline until someone loads it.
Each read applies the due transitions of the markets it reaches:

- A market page, or an action on one market, applies that market's first.
- `GET /api/markets` applies them to the markets on the requested page. With
  `status`, the page holds markets whose current status matches and `offset`
  counts only those: an open market past its close time is closed, so it is
  listed under `closed`, not `open`. To build that page, the request applies
  the transitions that could move a market into or out of the filter, in list
  order up to the page's last market. `admin_review` therefore settles no
  undisputed proposal, but it does count a vote that has ended, which can
  resolve the market instead. A failed transition fails the request.
  The hot and top lists rank only open markets before their close time, so
  they apply none. Trending applies them to the markets it returns.
- `GET /api/markets/resolutions` and the admin queue counts, dispute cases and
  Resolve Markets list first apply every due transition in the database.
  Approve New Markets first denies every pending proposal past its close date.

An already open market page hides the bet form at `close_at` and checks the
deadline again on submission. The cached status can still read `open` until
the next API read. The database enforces the cutoff using its own clock.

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
    C -->|Admin proposes with evidence after 72 hours| PP
    C -.->|Nobody acts| C

    PP -->|Window ends with no concern filed| R([resolved: proposed outcome])
    PP -->|Someone other than the proposer files the first concern| DS["disputed<br/>(48h neutral vote; more concerns may join)"]

    DS -->|Voting ends: 3+ votes and no tie| R2([resolved: vote winner])
    DS -->|Voting ends: under 3 votes or a tie| AR["admin_review<br/>(shown in Resolve Markets)"]

    PC -->|Window ends: 3+ votes and no tie| R3([resolved: vote winner])
    PC -->|Window ends: under 3 votes or a tie| AR

    AR -->|Admin decides YES / NO on a binary market| R4([resolved: payout])
    AR -->|Admin decides AMBIGUOUS| R5([resolved: every bet refunded])
```

After 72 elapsed hours from betting close, an admin can propose YES or NO on
a closed binary market with no proposal or community vote. They record
evidence and the creator receives an immediate market notification. The same
24-hour dispute window begins at submission. The creator may contest an
admin proposal. The proposing admin cannot file a concern, vote on the
dispute, or make the final adjudication on escalation.

### Who may file a concern

Filing a concern (`POST /api/markets/{id}/dispute`) and voting on the resulting
dispute are separate permissions. For the market's creator:

| How the outcome is determined | May the creator file? |
| --- | --- |
| The creator proposes YES/NO | No, even when another participant has already opened a case on that proposal. |
| The creator delegates to community resolution | No. Delegation starts a community vote and supplies no proposal to challenge. |
| A different admin proposes YES/NO through creator follow-up (an admin proposal) | Yes. The creator may open the case during the proposal window, or add their one concern to an existing case while its submission window is open. The proposing admin cannot file. |
| An admin makes the final adjudication in admin review, or the market has otherwise settled | No. Filing cannot reopen it. |

The creator never votes on a dispute, including one they were eligible to file.
Each person submits at most one concern per case.

## What the resolution screens show

Home (Pending Resolution), `/resolutions` and the market page read the stage
from `status` and `proposed_outcome` with `resolutionStage`
(`frontend/src/features/resolution/resolution-stage.ts`), not from which timestamp is filled.
Closing a market sets `resolution_window_end` in SQL, so a proposal can carry
that old value beside its later `dispute_deadline`.

| Stage | Fields | Deadline shown | Action | Voter reward |
| --- | --- | --- | --- | --- |
| Closed, awaiting a decision | `status = closed` | None | The creator proposes or starts community resolution; after 72 hours an admin may propose on a binary market | No |
| Proposal awaiting concerns (creator or admin) | `pending_resolution` with `proposed_outcome` | `dispute_deadline` | A link to the market page's concern form while the deadline is active. The proposer sees why they cannot file. The form closes at the deadline on an open page | No |
| Community vote | `pending_resolution`, no `proposed_outcome` | `resolution_window_end` | `POST /community-vote`, with the totals read from `/community-votes/tally` | 4% of the pool shared among winning voters when the community vote settles the market |
| Disputed proposal | `disputed` | `voting_ends_at` (the dispute's `voting_deadline`) | `POST /dispute/vote`, with the totals read from `/dispute/votes/tally`; shown only when the caller's dispute eligibility allows it | No |

On both the resolution card and the market page, a recorded dispute vote
prevents a second submission. If eligibility already shows the vote but
the tally predates it, the screen confirms the vote and hides the old counts
while it refreshes the tally.

The notification bell shows the full close notice. It lists the creator's
choices to propose YES or NO with a 24-hour concern window, or to start a
24-hour community vote. Each voting countdown shows when voting ends. A vote
with no quorum or a tie goes to admin review.

## Where each status appears for admins

The admin dashboard (`/admin`) opens with the market queues. **Review proposals**
opens `/admin/review`. **Resolve markets** opens `/admin/resolve` for escalations
from either resolution track. **Monitor disputes** opens the view-only Voting
filter at `/admin/disputes?status=disputed`. A direct visit to `/admin/disputes`
includes both voting and escalated cases. **Creator follow-up** links to the eligible markets at `/admin/creator-follow-up`.
User and platform activity statistics appear below the queues.

Super admins reach **Manage User Roles** (`/admin/users`) from the Users
panel. It opens on every account, by Andrew ID from A to Z, and a partial
Andrew ID narrows the list. **Platform Statistics** (`/admin/stats`) is no longer linked from the
dashboard but stays available at its URL.

| Status | Admin panel location | Admin action available |
| --- | --- | --- |
| `pending_review` | Approve New Markets, **Pending Approval** (oldest 1,000) | Approve, edit or deny |
| `denied` | Approve New Markets, **Denied** (latest 50) | None |
| `open` | Approve New Markets, **Approved** (badge: Open) | Backroll panel on the market page |
| `closed` | Approve New Markets, **Approved** (badge: Closed) | Backroll panel on the market page; resolution reminders |
| `pending_resolution` | Approve New Markets, **Approved** (badge: Pending Resolution) | Backroll panel on the market page |
| `disputed` | Monitor Disputes, **Voting**; **Approved** (badge: Disputed) | Read concerns and tallies; vote like any neutral user; backroll |
| `admin_review` (from a dispute) | Resolve Markets (decide here); Monitor Disputes, **Pending Admin**; **Approved** (badge: Pending Admin) | Adjudicate in Resolve Markets under the rules above |
| `admin_review` (from community resolution) | Resolve Markets (no dispute case, so not in Monitor Disputes); **Approved** (badge: Pending Admin) | Adjudicate in Resolve Markets under the rules above |
| `resolved` | Approve New Markets, **Approved** (badge: Resolved) | None (backroll refuses resolved markets) |

Platform Statistics counts markets in every status, and covers all time. Its
active bets are those on a market that is not yet resolved, including
`admin_review`, as on the dashboard. `admin_platform_stats` counts every row in
SQL.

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
  refunded bettors, cannot vote; the proposing admin cannot either. Filing is
  separate: anyone except the proposer can file one concern, and the creator
  only against an admin proposal ([who may file](#who-may-file-a-concern)).
  See [AUTHZ_MATRIX.md](AUTHZ_MATRIX.md).

## Dashboard statistics and queues

The dashboard reads `GET /api/admin/dashboard/activity` and
`GET /api/admin/dashboard/queues`. Both count every row in SQL
(`admin_dashboard_activity`, `admin_market_queues`), so API row limits cannot
truncate a total.

**Statistics.** The Users panel shows all accounts split into users and admins
(admin and super admin together). The activity panel has a period selector:
This week (the default), This month or All time, with the leaderboard's Eastern
calendar boundaries (weeks start Monday 12:00 AM ET). The period applies to:

- **Closed markets:** markets whose `close_at` fell in the period and have
  passed it, counted once whatever their later status. Pending and denied
  proposals never opened. The market total (every status) and the open count
  are current.
- **Bets:** one per `bet_placement` ledger entry in the period, split into
  active (the market is not yet resolved, including `admin_review`) and past
  (settled, refunded on an AMBIGUOUS decision, or cancelled by a backroll).
- **Bettors:** distinct accounts with a placement in the period; a later refund
  keeps the participation.
- **Tartan Coins traded:** the sum of those placements' stakes. Payouts,
  refunds and grants add nothing.

**Queues.** Four queue links show current counts, independent of the
period. The queues endpoint applies expired transitions first, so a market is
counted where it has effectively arrived. The page polls every minute and also
refetches at the next deadline that can move a market between queues.
After a successful queue read, the visible activity figures are fetched again
so they reflect any resulting closures or settlements. A failed background
refresh displays the last successful timestamp beside a retry control.

| Stage | Counts | Timer | Flagged at |
| --- | --- | --- | --- |
| Review proposals | `pending_review` markets whose `close_at` has not passed | Oldest submission (`created_at`) | 72 hours |
| Monitor disputes | `disputed` markets whose dispute vote is still running | Time until the earliest `disputes.voting_deadline` | Never (countdown) |
| Resolve markets | Every `admin_review` market | Longest wait since the vote ended: `disputes.voting_deadline`, or `resolution_window_end` for a community vote | 24 hours |
| Creator follow-up | Binary markets still awaiting a proposal or community vote at least 72 hours after betting closed | Longest wait since `close_at` | 72 hours |

A flagged timer turns red and gains a warning icon, and its accessible name
ends in "overdue". Thresholds compare exact elapsed time; labels round down
("Oldest 2d" until the full 72 hours). Hover or keyboard focus shows the full
timestamp and threshold. An empty queue shows 0 and no timer. A market leaves creator follow-up once an admin or creator starts a resolution track.
