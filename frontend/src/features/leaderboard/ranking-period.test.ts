import { expect, test } from "vitest";
import {
  easternWeekLabel,
  formatCountdown,
  msUntilReset,
} from "./ranking-period";

test("the Eastern week starts at Monday midnight even across years", () => {
  const monday = Date.parse("2024-01-01T05:00:00Z");
  expect(easternWeekLabel(monday - 1000)).toBe("Week of Dec 25");
  expect(msUntilReset("weekly", monday - 1000)).toBe(1000);
  expect(easternWeekLabel(monday)).toBe("Week of Jan 1");
  expect(msUntilReset("weekly", monday)).toBe(7 * 86400000);
});

test("monthly reset follows Eastern midnight in daylight time", () => {
  const july = Date.parse("2026-07-01T04:00:00Z");
  expect(msUntilReset("monthly", july - 1000)).toBe(1000);
  expect(msUntilReset("monthly", july)).toBe(31 * 86400000);
});

test("countdown shows two largest units and at least one minute", () => {
  expect(formatCountdown(1501 * 60000)).toBe("1d 1h");
  expect(formatCountdown(61 * 60000)).toBe("1h 1m");
  expect(formatCountdown(59000)).toBe("1m");
});
