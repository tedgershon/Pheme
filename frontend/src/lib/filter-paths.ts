// Shareable paths for the Markets and Leaderboard filters (#133), and the
// query parameters for Markets sorting and the Positions filters (#169).
//
//   /markets[/<topic>][?sort=<sort>]
//   /leaderboard[/month|/all][/<topic>]
//   /profile and /portfolio[?topic=<topic>&status=open|closed&sort=<sort>]
//
// An unknown or absent parameter is the default, which is never written.
//
// The defaults (All topics, This week) have no segment. Topic slugs come from
// CATEGORIES; none may collide with "all", "create", "week" or "month".
// Market pages share /markets/<segment> (market-paths.ts): a new category's
// slug must also be reserved from market slugs in the database
// (private.market_slug_reserved).

import { CATEGORIES } from "@/lib/constants";
import { type MarketSort, marketSortFromParam } from "@/lib/market-sort";
import type { RankingPeriod } from "@/lib/types";

/** Lowercase, hyphenated path segment for a topic: "Greek Life" -> "greek-life". */
export function topicSlug(topic: string) {
  return topic.toLowerCase().replace(/\s+/g, "-");
}

/** The topic a path segment names, or null when it names none. */
export function topicFromSlug(slug: string) {
  return CATEGORIES.find((topic) => topicSlug(topic) === slug) ?? null;
}

// ── Markets ─────────────────────────────────────────────────────────────

export const MARKETS_PATH = "/markets";

/** /markets/all names the All filter explicitly; it redirects to /markets. */
export const ALL_TOPICS_SEGMENT = "all";

/** Canonical Markets path for a topic (null for All) and sort (null for none). */
export function marketsPath(
  topic: string | null,
  sort: MarketSort | null = null,
) {
  const path = topic ? `${MARKETS_PATH}/${topicSlug(topic)}` : MARKETS_PATH;
  return sort ? `${path}?sort=${sort}` : path;
}

/** The topic selected by a Markets path; null for All and other paths. */
export function marketsTopic(pathname: string) {
  const segments = pathSegments(pathname);
  return segments.length === 2 && segments[0] === "markets"
    ? topicFromSlug(segments[1])
    : null;
}

// ── Leaderboard ─────────────────────────────────────────────────────────

export const LEADERBOARD_PATH = "/leaderboard";

export const BOARD_PERIODS = [
  "weekly",
  "monthly",
  "all_time",
] as const satisfies readonly RankingPeriod[];
export type BoardPeriod = (typeof BOARD_PERIODS)[number];

/** Path segment for each period. This week is the default and is omitted. */
export const PERIOD_SEGMENTS: Record<BoardPeriod, string> = {
  weekly: "week",
  monthly: "month",
  all_time: "all",
};

export interface LeaderboardFilters {
  period: BoardPeriod;
  /** null = All topics */
  topic: string | null;
}

export const DEFAULT_LEADERBOARD_FILTERS: LeaderboardFilters = {
  period: "weekly",
  topic: null,
};

/** Canonical Leaderboard path: period first, then topic, defaults omitted. */
export function leaderboardPath({ period, topic }: LeaderboardFilters) {
  return [
    LEADERBOARD_PATH,
    ...(period === "weekly" ? [] : [PERIOD_SEGMENTS[period]]),
    ...(topic ? [topicSlug(topic)] : []),
  ].join("/");
}

/**
 * Filters named by the segments after /leaderboard, or null when they name
 * none. Accepts the explicit `week` segment, which is not canonical.
 */
export function parseLeaderboardSegments(
  segments: readonly string[],
): LeaderboardFilters | null {
  const period = BOARD_PERIODS.find((p) => PERIOD_SEGMENTS[p] === segments[0]);
  const rest = period ? segments.slice(1) : segments;
  if (rest.length > 1) return null;
  const topic = rest.length ? topicFromSlug(rest[0]) : null;
  if (rest.length && !topic) return null;
  return { period: period ?? "weekly", topic };
}

/** The filters a Leaderboard path selects; the defaults for other paths. */
export function leaderboardFilters(pathname: string): LeaderboardFilters {
  const [first, ...rest] = pathSegments(pathname);
  return (
    (first === "leaderboard" && parseLeaderboardSegments(rest)) ||
    DEFAULT_LEADERBOARD_FILTERS
  );
}

// ── Positions ───────────────────────────────────────────────────────────

export const POSITION_STATUSES = ["all", "open", "closed"] as const;
export type PositionStatus = (typeof POSITION_STATUSES)[number];

export interface PositionFilters {
  /** null = All topics */
  topic: string | null;
  status: PositionStatus;
  /** null = most recent bet first */
  sort: MarketSort | null;
}

export const DEFAULT_POSITION_FILTERS: PositionFilters = {
  topic: null,
  status: "all",
  sort: null,
};

/** The Positions filters a page's query string selects. */
export function positionFilters(
  params: Pick<URLSearchParams, "get">,
): PositionFilters {
  const status = params.get("status");
  return {
    topic: topicFromSlug(params.get("topic") ?? ""),
    status: POSITION_STATUSES.find((s) => s === status) ?? "all",
    sort: marketSortFromParam(params.get("sort")),
  };
}

/** `page` (/profile or /portfolio) with the Positions filters applied. */
export function positionsPath(
  page: string,
  { topic, status, sort }: PositionFilters,
) {
  const params = new URLSearchParams();
  if (topic) params.set("topic", topicSlug(topic));
  if (status !== "all") params.set("status", status);
  if (sort) params.set("sort", sort);
  return params.size ? `${page}?${params}` : page;
}

// ── Shared ──────────────────────────────────────────────────────────────

/**
 * The unfiltered page for a filtered view (/markets for /markets/sports), so
 * navigation can mark it current. Other paths are returned unchanged.
 */
export function unfilteredPath(pathname: string) {
  if (marketsTopic(pathname)) return MARKETS_PATH;
  const [first, ...rest] = pathSegments(pathname);
  if (first === "leaderboard" && parseLeaderboardSegments(rest)) {
    return LEADERBOARD_PATH;
  }
  return pathname;
}

/**
 * Shows a filtered view as a new history entry without a server round trip.
 * Next.js syncs usePathname and useSearchParams with pushState, and
 * Back/Forward restore them.
 */
export function pushFilterPath(path: string) {
  if (window.location.pathname + window.location.search !== path) {
    window.history.pushState(null, "", path);
  }
}

function pathSegments(pathname: string) {
  return pathname.split("/").filter(Boolean);
}
