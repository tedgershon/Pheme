import { describe, expect, it } from "vitest";
import {
  closedLabel,
  disputeCountdown,
  longDuration,
  nextQueueEvent,
  shortDuration,
  WAIT_THRESHOLD_MS,
  waitIndicator,
} from "../admin-dashboard";
import type { MarketQueues } from "../types";

const now = Date.parse("2026-12-06T12:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const ahead = (ms: number) => new Date(now + ms).toISOString();
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

function queues(over: Partial<MarketQueues> = {}): MarketQueues {
  return {
    generated_at: new Date(now).toISOString(),
    awaiting_approval: { count: 0, oldest_at: null },
    disputes_to_monitor: { count: 0, next_deadline_at: null },
    awaiting_resolution: { count: 0, oldest_at: null },
    awaiting_creator: { count: 0, oldest_at: null },
    creator_follow_up: { count: 0, oldest_at: null },
    next_change_at: null,
    ...over,
  };
}

describe("durations", () => {
  it("round down to the largest whole unit", () => {
    expect(shortDuration(3 * day + 23 * hour)).toBe("3d");
    expect(shortDuration(day - 1)).toBe("23h");
    expect(shortDuration(6 * hour)).toBe("6h");
    expect(shortDuration(59 * minute + 59_000)).toBe("59m");
    expect(shortDuration(10_000)).toBe("1m");
    expect(shortDuration(0)).toBe("1m");
    expect(longDuration(3 * day)).toBe("3 days");
    expect(longDuration(hour)).toBe("1 hour");
    expect(longDuration(minute)).toBe("1 minute");
    expect(longDuration(25 * minute)).toBe("25 minutes");
  });
});

describe("waitIndicator", () => {
  // Each wait is flagged from exactly its threshold, never an instant before.
  for (const [queue, threshold] of Object.entries(WAIT_THRESHOLD_MS) as [
    keyof typeof WAIT_THRESHOLD_MS,
    number,
  ][]) {
    it(`flags the ${queue} queue at ${threshold / hour} hours`, () => {
      expect(waitIndicator(queue, ago(threshold - 1), now).overdue).toBe(false);
      expect(waitIndicator(queue, ago(threshold), now).overdue).toBe(true);
      expect(waitIndicator(queue, ago(threshold + day), now).overdue).toBe(
        true,
      );
    });
  }

  it("checks the threshold before rounding the label", () => {
    // 71h59m displays as 2d but is not yet overdue; 72h displays as 3d.
    const before = waitIndicator("approval", ago(72 * hour - minute), now);
    expect(before).toMatchObject({ label: "Oldest 2d", overdue: false });
    expect(before.accessibleLabel).toBe("Oldest proposal has waited 2 days");
    const at = waitIndicator("approval", ago(72 * hour), now);
    expect(at).toMatchObject({ label: "Oldest 3d", overdue: true });
    expect(at.accessibleLabel).toBe(
      "Oldest proposal has waited 3 days, overdue",
    );
    // 23h59m of the 24-hour resolution wait reads 23h and is not overdue.
    expect(waitIndicator("resolution", ago(day - minute), now)).toMatchObject({
      label: "Oldest 23h",
      overdue: false,
    });
  });

  it("names the start time and threshold for hover and focus", () => {
    const { detail } = waitIndicator("creator", ago(4 * day), now);
    expect(detail).toMatch(
      /^Betting closed Dec 2, .+\. Flagged after 72 hours\.$/,
    );
    expect(waitIndicator("resolution", ago(hour), now).detail).toMatch(
      /^Vote ended .+\. Flagged after 24 hours\.$/,
    );
  });
});

describe("disputeCountdown", () => {
  it("counts down without ever flagging", () => {
    const countdown = disputeCountdown(ahead(6 * hour + 30 * minute), now);
    expect(countdown).toMatchObject({ label: "Ends in 6h", overdue: false });
    expect(countdown.accessibleLabel).toBe(
      "Earliest dispute vote ends in 6 hours",
    );
    expect(disputeCountdown(ahead(0), now).label).toBe("Deadline passed");
    expect(disputeCountdown(ahead(-minute), now).label).toBe("Deadline passed");
  });
});

describe("nextQueueEvent", () => {
  it("is null for empty queues", () => {
    expect(nextQueueEvent(queues(), now)).toBeNull();
  });

  it("refetches when a dispute vote or another deadline passes", () => {
    const q = queues({
      disputes_to_monitor: { count: 1, next_deadline_at: ahead(6 * hour) },
      next_change_at: ahead(3 * hour),
    });
    expect(nextQueueEvent(q, now)).toEqual({
      at: now + 3 * hour,
      refetch: true,
    });
    expect(nextQueueEvent(q, now + 3 * hour)).toEqual({
      at: now + 6 * hour,
      refetch: true,
    });
  });

  it("re-renders when the oldest wait reaches its threshold", () => {
    const q = queues({
      awaiting_resolution: { count: 1, oldest_at: ago(23 * hour) },
      awaiting_creator: { count: 2, oldest_at: ago(10 * hour) },
      next_change_at: ahead(2 * hour),
    });
    expect(nextQueueEvent(q, now)).toEqual({ at: now + hour, refetch: false });
    // Past every crossing, only the deadline is left.
    expect(nextQueueEvent(q, now + hour)).toEqual({
      at: now + 2 * hour,
      refetch: true,
    });
    expect(nextQueueEvent(q, now + 2 * hour)).toEqual({
      at: now + 62 * hour,
      refetch: false,
    });
  });
});

describe("closedLabel", () => {
  it("names the period", () => {
    expect(closedLabel("weekly")).toBe("Closed this week");
    expect(closedLabel("monthly")).toBe("Closed this month");
    expect(closedLabel("all_time")).toBe("Closed all time");
  });
});
