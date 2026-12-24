import { expect, test } from "vitest";
import type { TrackProgress } from "@/lib/types";
import {
  effectiveTierOf,
  normalizeEquippedBadges,
  summarizeRewards,
} from "./progress";

function track(
  name: string,
  value: number,
  thresholds: number[],
): TrackProgress {
  return {
    track: name,
    track_display_name: name,
    track_description: "",
    current_value: value,
    current_tier: 0,
    max_tier: thresholds.length,
    next_threshold: thresholds.find((t) => t > value) ?? null,
    tiers: thresholds.map((threshold, index) => ({
      id: name + index,
      track: name,
      tier: index + 1,
      threshold,
      name,
      color: "",
      description: "",
    })),
  };
}

test("empty equipment slots do not count as an explicit selection", () => {
  expect(normalizeEquippedBadges(null)).toEqual({});
  expect(normalizeEquippedBadges({ oracle: "", degen: "d1" })).toEqual({
    degen: "d1",
  });
});

test("reaching a threshold unlocks the tier and falling below it keeps an earned tier", () => {
  const balance = track("steel_baron", 100, [50, 100]);
  expect(effectiveTierOf(balance)).toBe(2);
  expect(
    effectiveTierOf({ ...balance, current_value: 10, current_tier: 1 }),
  ).toBe(1);
});

test("closest badge uses relative progress toward the next unearned tier", () => {
  const oracle = track("oracle", 4, [5]);
  const degen = track("degen", 90, [50, 100]);
  expect(summarizeRewards([oracle, degen])).toMatchObject({
    total: 3,
    earned: 1,
    closest: { track: degen, next: degen.tiers[1], remaining: 10 },
  });
});

test("completed tracks have no next badge", () => {
  expect(summarizeRewards([track("oracle", 5, [5])]).closest).toBeUndefined();
});
