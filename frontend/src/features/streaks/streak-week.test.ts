import { describe, expect, it } from "vitest";
import { streakWeek } from "./streak-week";

describe("streakWeek", () => {
  const monday = Date.parse("2026-01-05T00:00:00-05:00");

  it("rolls the week forward at Eastern midnight", () => {
    const labels = (now: number) => streakWeek(0, now).map((day) => day.label);
    expect(labels(monday - 1)).toEqual(["M", "T", "W", "T", "F", "S", "Today"]);
    expect(labels(monday)).toEqual(["T", "W", "T", "F", "S", "S", "Today"]);
    expect(streakWeek(0, monday).map((day) => day.isToday)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it.each([
    [0, []],
    [3, [4, 5, 6]],
    [7, [0, 1, 2, 3, 4, 5, 6]],
    [8, [0, 1, 2, 3, 4, 5, 6]],
  ] as const)("marks visited days for a %i-day streak", (current, expected) => {
    const days = streakWeek(current, monday);
    expect(days.flatMap((day, i) => (day.visited ? [i] : []))).toEqual(
      expected,
    );
  });
});
