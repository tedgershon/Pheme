import { easternDateKey, easternWallClock } from "@/lib/eastern-time";
import type { BoardPeriod } from "@/lib/filter-paths";

const DAY_MS = 24 * 60 * 60 * 1000;

export const PERIOD_LABELS: Record<BoardPeriod, string> = {
  weekly: "This week",
  monthly: "This month",
  all_time: "All time",
};

export type ResetPeriod = "daily" | "weekly" | "monthly";

/**
 * Milliseconds until the period resets: Eastern midnight, Monday 12:00 AM or
 * the first of the month. Wall-clock arithmetic; a DST change can shift the
 * countdown by an hour on its night, which is fine for a label.
 */
export function msUntilReset(period: ResetPeriod, now = Date.now()): number {
  const c = easternWallClock(now);
  const nowWall = Date.UTC(
    c.year,
    c.month - 1,
    c.day,
    c.hour,
    c.minute,
    c.second,
  );
  const midnight = Date.UTC(c.year, c.month - 1, c.day);
  let target = midnight + DAY_MS;
  if (period === "weekly") {
    const daysToMonday = (8 - c.weekday) % 7 || 7;
    target = midnight + daysToMonday * DAY_MS;
  } else if (period === "monthly") {
    target = Date.UTC(c.year, c.month, 1);
  }
  return Math.max(0, target - nowWall);
}

/** "4h 52m", "2d 6h" or "12m". */
export function formatCountdown(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days}d ${hours % 24}h`;
  if (hours >= 1) return `${hours}h ${minutes % 60}m`;
  return `${Math.max(1, minutes)}m`;
}

/** "Week of Nov 23" for the current Eastern week (from Monday). */
export function easternWeekLabel(now = Date.now()): string {
  const c = easternWallClock(now);
  const daysSinceMonday = (c.weekday + 6) % 7;
  const monday = new Date(
    Date.UTC(c.year, c.month - 1, c.day) - daysSinceMonday * DAY_MS,
  );
  return `Week of ${monday.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

export function podiumTitle(period: BoardPeriod) {
  if (period === "weekly") return "This week’s top callers";
  if (period === "monthly") return "This month’s top callers";
  return "All-time top callers";
}

export function periodCaption(period: BoardPeriod) {
  if (period === "weekly") {
    return `${easternWeekLabel()} · resets Monday 12:00 AM ET`;
  }
  if (period === "monthly") {
    const [year, month] = easternDateKey().split("-").map(Number);
    const name = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(
      "en-US",
      { month: "long", timeZone: "UTC" },
    );
    const next = new Date(Date.UTC(year, month, 1)).toLocaleDateString(
      "en-US",
      { month: "short", day: "numeric", timeZone: "UTC" },
    );
    return `${name} · resets ${next} 12:00 AM ET`;
  }
  return "Every resolved market";
}
