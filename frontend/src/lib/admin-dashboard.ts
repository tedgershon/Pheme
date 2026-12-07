/**
 * Queue timers on the admin dashboard (#164). Thresholds compare exact
 * elapsed milliseconds; labels are rounded down only for display.
 */
import type { DashboardPeriod, MarketQueues } from "./types";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export type WaitQueue = "approval" | "resolution" | "creator";

/** Elapsed wait at which a queue's oldest market is flagged as overdue. */
export const WAIT_THRESHOLD_MS: Record<WaitQueue, number> = {
  approval: 72 * HOUR_MS,
  resolution: 24 * HOUR_MS,
  creator: 72 * HOUR_MS,
};

const WAIT_SUBJECT: Record<WaitQueue, string> = {
  approval: "Oldest proposal",
  resolution: "Longest admin resolution wait",
  creator: "Longest creator follow-up wait",
};

const WAIT_SINCE: Record<WaitQueue, string> = {
  approval: "Submitted",
  resolution: "Vote ended",
  creator: "Betting closed",
};

/** "45m", "6h" or "3d", rounded down; at least "1m". */
export function shortDuration(ms: number): string {
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d`;
  if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)}h`;
  return `${Math.max(1, Math.floor(ms / MINUTE_MS))}m`;
}

/** "3 days", "1 hour" or "12 minutes", rounded down; at least a minute. */
export function longDuration(ms: number): string {
  const [n, unit] =
    ms >= DAY_MS
      ? [Math.floor(ms / DAY_MS), "day"]
      : ms >= HOUR_MS
        ? [Math.floor(ms / HOUR_MS), "hour"]
        : [Math.max(1, Math.floor(ms / MINUTE_MS)), "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** "Dec 3, 2:15 PM EST" in the viewer's time zone. */
export function fullTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export interface TimerIndicator {
  /** Visible text: "Oldest 3d" or "Ends in 6h". */
  label: string;
  overdue: boolean;
  /** Read by screen readers in place of the visible text. */
  accessibleLabel: string;
  /** Shown on hover and keyboard focus: the full timestamp and threshold. */
  detail: string;
}

export function waitIndicator(
  queue: WaitQueue,
  startedAt: string,
  now: number,
): TimerIndicator {
  const elapsed = Math.max(0, now - Date.parse(startedAt));
  const threshold = WAIT_THRESHOLD_MS[queue];
  const overdue = elapsed >= threshold;
  return {
    label: `Oldest ${shortDuration(elapsed)}`,
    overdue,
    accessibleLabel: `${WAIT_SUBJECT[queue]} has waited ${longDuration(elapsed)}${overdue ? ", overdue" : ""}`,
    detail: `${WAIT_SINCE[queue]} ${fullTimestamp(startedAt)}. Flagged after ${threshold / HOUR_MS} hours.`,
  };
}

/** Time left in the earliest running dispute vote; a countdown, never flagged. */
export function disputeCountdown(
  deadline: string,
  now: number,
): TimerIndicator {
  const remaining = Math.max(0, Date.parse(deadline) - now);
  return {
    label: remaining
      ? `Ends in ${shortDuration(remaining)}`
      : "Deadline passed",
    overdue: false,
    accessibleLabel: remaining
      ? `Earliest dispute vote ends in ${longDuration(remaining)}`
      : "Dispute voting deadline passed",
    detail: `Voting ends ${fullTimestamp(deadline)}.`,
  };
}

/**
 * The next instant the dashboard must change on its own: a deadline that can
 * move a market between queues (`refetch`), or a wait crossing its threshold
 * (`rerender`). Null when nothing is pending.
 */
export function nextQueueEvent(
  queues: MarketQueues,
  now: number,
): { at: number; refetch: boolean } | null {
  const refetchAt = [
    queues.next_change_at,
    queues.disputes_to_monitor.next_deadline_at,
  ]
    .filter((iso): iso is string => iso !== null)
    .map((iso) => Date.parse(iso))
    .filter((at) => at > now);
  const crossings = (
    [
      ["approval", queues.awaiting_approval.oldest_at],
      ["resolution", queues.awaiting_resolution.oldest_at],
      ["creator", queues.awaiting_creator.oldest_at],
    ] as const
  )
    .filter((entry): entry is [WaitQueue, string] => entry[1] !== null)
    .map(([queue, iso]) => Date.parse(iso) + WAIT_THRESHOLD_MS[queue])
    .filter((at) => at > now);
  const nextRefetch = Math.min(...refetchAt);
  const nextCrossing = Math.min(...crossings);
  if (!Number.isFinite(nextRefetch) && !Number.isFinite(nextCrossing)) {
    return null;
  }
  return nextRefetch <= nextCrossing
    ? { at: nextRefetch, refetch: true }
    : { at: nextCrossing, refetch: false };
}

export const DASHBOARD_PERIODS = [
  "weekly",
  "monthly",
  "all_time",
] as const satisfies readonly DashboardPeriod[];

export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriod, string> = {
  weekly: "This week",
  monthly: "This month",
  all_time: "All time",
};

/** "Closed this week", "Closed this month" or "Closed all time". */
export function closedLabel(period: DashboardPeriod): string {
  return `Closed ${DASHBOARD_PERIOD_LABELS[period].toLowerCase()}`;
}
