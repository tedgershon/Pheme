/**
 * Visit streaks and leaderboard periods run on Eastern time (America/New_York),
 * matching the backend. These helpers read the Eastern wall clock with Intl so
 * they work in any browser time zone.
 */

const TIME_ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60 * 1000;

interface WallClock {
  year: number;
  month: number; // 1-12
  day: number;
  weekday: number; // 0 = Sunday
  hour: number;
  minute: number;
  second: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function easternWallClock(now: number): WallClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(now));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "0";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: WEEKDAYS.indexOf(get("weekday")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    second: Number(get("second")),
  };
}

/** The Eastern calendar date, YYYY-MM-DD. */
export function easternDateKey(now = Date.now()): string {
  const { year, month, day } = easternWallClock(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

export interface StreakDay {
  /** One-letter weekday, or "Today". */
  label: string;
  /** Visited: inside the current streak. */
  visited: boolean;
  isToday: boolean;
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * The last seven Eastern days, oldest first, ending today. The current streak
 * counts consecutive visits ending today, so its last `current` days are
 * visited.
 */
export function streakWeek(current: number, now = Date.now()): StreakDay[] {
  const today = easternWallClock(now).weekday;
  return Array.from({ length: 7 }, (_, i) => {
    const daysAgo = 6 - i;
    const isToday = daysAgo === 0;
    return {
      label: isToday ? "Today" : DAY_LETTERS[(today - daysAgo + 7) % 7],
      visited: daysAgo < current,
      isToday,
    };
  });
}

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
