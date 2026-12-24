import type { EquippedBadgesMap, TrackProgress } from "@/lib/types";

export function normalizeEquippedBadges(
  source: EquippedBadgesMap | null | undefined,
): EquippedBadgesMap {
  if (!source) return {};

  const normalized: EquippedBadgesMap = {};
  for (const [track, badgeId] of Object.entries(source)) {
    if (!badgeId) continue;
    normalized[track] = badgeId;
  }
  return normalized;
}

/** The highest tier reached, by earned badge or by the current value. */
export function effectiveTierOf(track: TrackProgress): number {
  const valueTier = track.tiers.reduce(
    (best, tier) =>
      track.current_value >= tier.threshold ? Math.max(best, tier.tier) : best,
    0,
  );
  return Math.max(track.current_tier, valueTier);
}

export function summarizeRewards(tracks: TrackProgress[]) {
  const total = tracks.reduce((sum, t) => sum + t.tiers.length, 0);
  const earned = tracks.reduce((sum, t) => sum + effectiveTierOf(t), 0);
  const closest = tracks
    .map((track) => {
      const tier = effectiveTierOf(track);
      const next = track.tiers.find((t) => t.tier > tier);
      if (!next || next.threshold <= 0) return null;
      return {
        track,
        next,
        ratio: Math.max(0, track.current_value) / next.threshold,
        remaining: Math.max(0, next.threshold - track.current_value),
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .sort((a, b) => b.ratio - a.ratio)[0];

  return { total, earned, closest };
}
