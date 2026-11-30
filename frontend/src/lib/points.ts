import type { PointsEntry } from "@/lib/types";

/**
 * Points (net profit on resolved markets) are always signed and never carry
 * the coin: "+2,480", "−120", "0". Coin balances never carry a sign.
 */
export function formatPoints(points: number): string {
  const rounded = Math.round(points);
  if (rounded > 0) return `+${rounded.toLocaleString("en-US")}`;
  if (rounded < 0) return `−${Math.abs(rounded).toLocaleString("en-US")}`;
  return "0";
}

/** Text color for a signed points value. */
export function pointsTone(points: number): string {
  if (points > 0) return "text-success";
  if (points < 0) return "text-danger";
  return "text-muted-foreground";
}

export interface MyStanding {
  entry: PointsEntry;
  /** Users ranked in the response; the API returns at most 100. */
  ranked: number;
  /** The next better rank and the points needed to pass it. */
  ahead: { rank: number; gap: number } | null;
}

/** The signed-in user's row on a points board, if it is in the response. */
export function findMyStanding(
  entries: PointsEntry[],
  userId: string,
): MyStanding | null {
  const index = entries.findIndex((entry) => entry.id === userId);
  if (index === -1) return null;
  const entry = entries[index];
  const next = entries
    .slice(0, index)
    .reverse()
    .find((other) => other.rank < entry.rank);
  return {
    entry,
    ranked: entries.length,
    ahead: next
      ? {
          rank: next.rank,
          gap: Math.max(1, Math.round(next.points - entry.points)),
        }
      : null,
  };
}

/** "46" or "100+" when the response hit the API limit. */
export function rankedCount(count: number): string {
  return count >= 100 ? "100+" : String(count);
}
