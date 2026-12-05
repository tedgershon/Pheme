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

/** Students on each page of the points board, the podium included. */
export const POINTS_PAGE_SIZE = 15;

const PODIUM_SIZE = 3;

export interface PointsPage {
  /** Zero-based page, clamped to the pages that exist. */
  page: number;
  pageCount: number;
  /** Index of the first entry on the page. */
  start: number;
  /** Index after the last entry on the page. */
  end: number;
  /** The top three, on the first page only. */
  podium: PointsEntry[];
  /** The list rows: entries 4 to 15 on the first page, all 15 after it. */
  rows: PointsEntry[];
  /**
   * The signed-in user's entry when it is on another page: `above` the rows
   * when it ranks earlier, `below` when later, with the count of entries
   * between it and the page.
   */
  pinned: {
    entry: PointsEntry;
    position: "above" | "below";
    between: number;
  } | null;
}

/** One page of a points board, in the order and ranks the API returned. */
export function pointsPage(
  entries: PointsEntry[],
  requested: number,
  userId: string | null,
): PointsPage {
  const pageCount = Math.max(1, Math.ceil(entries.length / POINTS_PAGE_SIZE));
  const page = Math.min(Math.max(0, requested), pageCount - 1);
  const start = page * POINTS_PAGE_SIZE;
  const end = Math.min(entries.length, start + POINTS_PAGE_SIZE);
  const shown = entries.slice(start, end);
  const myIndex = userId
    ? entries.findIndex((entry) => entry.id === userId)
    : -1;
  let pinned: PointsPage["pinned"] = null;
  if (myIndex !== -1 && myIndex < start) {
    pinned = {
      entry: entries[myIndex],
      position: "above",
      between: start - myIndex - 1,
    };
  } else if (myIndex >= end) {
    pinned = {
      entry: entries[myIndex],
      position: "below",
      between: myIndex - end,
    };
  }
  return {
    page,
    pageCount,
    start,
    end,
    podium: page === 0 ? shown.slice(0, PODIUM_SIZE) : [],
    rows: page === 0 ? shown.slice(PODIUM_SIZE) : shown,
    pinned,
  };
}

/** "46" or "100+" when the response hit the API limit. */
export function rankedCount(count: number): string {
  return count >= 100 ? "100+" : String(count);
}
