/**
 * Helpers for <input type="datetime-local"> and close-at display.
 * API timestamps are UTC; datetime-local uses the viewer's local wall clock.
 */

/** Fill a datetime-local input from an ISO / API string (local YYYY-MM-DDTHH:mm). */
export function formatForDatetimeLocal(iso: string | undefined | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Send datetime-local value to the API as ISO UTC. */
export function datetimeLocalToIso(value: string): string {
  return new Date(value).toISOString();
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Under a day to close, labels count down in hours and minutes. */
export function closesWithinADay(closeAt: string, now = Date.now()): boolean {
  const ms = new Date(closeAt).getTime() - now;
  return ms > 0 && ms < DAY_MS;
}

/**
 * A market's close label: hours and minutes under a day ("Closes in 5h 12m"),
 * whole days under 30 days ("Closes in 3 days"), otherwise the date.
 */
export function formatTimeUntilClose(closeAt: string, now = Date.now()) {
  const close = new Date(closeAt);
  const ms = close.getTime() - now;
  if (Number.isNaN(ms)) return "—";
  if (ms <= 0) return "Closed";
  if (ms < HOUR_MS) {
    return `Closes in ${Math.max(1, Math.floor(ms / MINUTE_MS))}m`;
  }
  if (ms < DAY_MS) {
    const hours = Math.floor(ms / HOUR_MS);
    const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS);
    return `Closes in ${hours}h ${minutes}m`;
  }
  if (ms < 30 * DAY_MS) {
    const days = Math.max(1, Math.round(ms / DAY_MS));
    return `Closes in ${days} ${days === 1 ? "day" : "days"}`;
  }
  return `Closes ${close.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })}`;
}

export function parseDateTimeLocal(value: string) {
  const [datePart, timePart] = value.split("T");
  if (!datePart || !timePart) return null;

  const [yearStr, monthStr, dayStr] = datePart.split("-");
  const [hourStr, minuteStr] = timePart.split(":");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);

  if ([year, month, day, hour, minute].some(Number.isNaN)) return null;
  return { year, month, day, hour, minute };
}

// Building an Intl formatter is far slower than using one, and resolving a
// wall time formats several instants.
const formatters = new Map<string, Intl.DateTimeFormat>();
function cachedFormatter(
  kind: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${kind}|${timeZone}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
    formatters.set(key, formatter);
  }
  return formatter;
}

function getOffsetMinutesAt(utcDate: Date, timeZone: string): number {
  const formatter = cachedFormatter("offset", timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  });
  const offsetPart = formatter
    .formatToParts(utcDate)
    .find((part) => part.type === "timeZoneName")?.value;

  if (!offsetPart || offsetPart === "GMT") return 0;

  const match = offsetPart.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  if (!match) return 0;

  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = Number(match[3] || "0");
  return sign * (hours * 60 + minutes);
}

/**
 * What a wall-clock time means in a zone. A time the clock skips (spring
 * forward) has no instant; a time it repeats (fall back) has two.
 */
export type ZonedResolution =
  | { kind: "invalid" }
  | { kind: "gap" }
  | { kind: "unique"; instant: Date }
  | { kind: "repeated"; earlier: Date; later: Date };

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * Find every instant whose wall clock in `timeZone` reads exactly `value`
 * (YYYY-MM-DDTHH:mm). Each candidate is checked by formatting it back, so a
 * skipped time is reported as a gap instead of being shifted to another hour.
 */
export function resolveZonedLocalDateTime(
  value: string,
  timeZone: string,
): ZonedResolution {
  const match = WALL_TIME.exec(value);
  if (!match) return { kind: "invalid" };
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const wallMillis = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC rolls an impossible date (Feb 30, 25:00) over; the wall clock of
  // the same millis in UTC must read back as typed.
  if (formatInstantInZone(new Date(wallMillis), "UTC") !== value) {
    return { kind: "invalid" };
  }

  const found = new Set<number>();
  try {
    // A zone changes offset at most once within two days, so the offsets a
    // day either side of the wall time cover both sides of any change.
    for (const probe of [wallMillis - DAY_MS, wallMillis + DAY_MS]) {
      const offset = getOffsetMinutesAt(new Date(probe), timeZone);
      const candidate = wallMillis - offset * 60_000;
      if (formatInstantInZone(new Date(candidate), timeZone) === value) {
        found.add(candidate);
      }
    }
  } catch {
    return { kind: "invalid" };
  }

  const [earlier, later] = [...found].sort((a, b) => a - b);
  if (earlier === undefined) return { kind: "gap" };
  if (later === undefined)
    return { kind: "unique", instant: new Date(earlier) };
  return {
    kind: "repeated",
    earlier: new Date(earlier),
    later: new Date(later),
  };
}

/**
 * Interpret a datetime-local wall-clock value in `timeZone` and return the UTC
 * instant. A skipped time returns null; a repeated time returns its first
 * occurrence (use resolveZonedLocalDateTime to see both).
 */
export function zonedLocalDateTimeToUtcDate(
  value: string,
  timeZone: string,
): Date | null {
  const resolution = resolveZonedLocalDateTime(value, timeZone);
  if (resolution.kind === "unique") return resolution.instant;
  if (resolution.kind === "repeated") return resolution.earlier;
  return null;
}

/** Inverse of zonedLocalDateTimeToUtcDate: a UTC instant as YYYY-MM-DDTHH:mm wall clock in `timeZone`. */
export function formatInstantInZone(date: Date, timeZone: string): string {
  const parts = cachedFormatter("wall", timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** The offset of `timeZone` at `date`, as "UTC-05:00". */
export function formatUtcOffset(date: Date, timeZone: string): string {
  const minutes = getOffsetMinutesAt(date, timeZone);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** An instant as a readable wall clock in `timeZone`: "Sun, Nov 7, 2027, 1:30 AM EST". */
export function formatInstantLong(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

/** A YYYY-MM-DDTHH:mm wall clock as typed, with no zone: "Mar 14, 2027, 2:30 AM". */
export function formatWallTime(value: string): string {
  const parsed = parseDateTimeLocal(value);
  if (!parsed) return value;
  const moment = new Date(
    Date.UTC(
      parsed.year,
      parsed.month - 1,
      parsed.day,
      parsed.hour,
      parsed.minute,
    ),
  );
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(moment);
}
