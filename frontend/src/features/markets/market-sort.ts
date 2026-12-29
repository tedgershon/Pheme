// The Sort by choices shared by Markets and Positions.

import type { Market } from "@/lib/types";
import { getMarketPool } from "./market-model";

export const MARKET_SORTS = [
  "pool-high",
  "pool-low",
  "closing-soon",
  "closing-late",
  "yes",
  "no",
] as const;
/** null keeps the list's own order. */
export type MarketSort = (typeof MARKET_SORTS)[number];

export const MARKET_SORT_LABELS: Record<MarketSort, string> = {
  "pool-high": "Size · largest pool first",
  "pool-low": "Size · smallest pool first",
  "closing-soon": "Date · soonest closing first",
  "closing-late": "Date · latest closing first",
  yes: "Yes % · highest first",
  no: "No % · highest first",
};

/** The sort a URL's `sort` parameter names, or null when it names none. */
export function marketSortFromParam(param: string | null): MarketSort | null {
  return MARKET_SORTS.find((sort) => sort === param) ?? null;
}

export type SortableMarket = Pick<
  Market,
  | "id"
  | "created_at"
  | "close_at"
  | "market_type"
  | "yes_pool_total"
  | "no_pool_total"
  | "options"
>;

/**
 * Where a market sits, lowest first. Null puts it after every other market:
 * an empty pool and a multichoice market have no Yes or No percentage.
 */
function sortKey(market: SortableMarket, sort: MarketSort): number | null {
  const pool = getMarketPool(market);
  switch (sort) {
    case "pool-low":
      return pool;
    case "pool-high":
      return -pool;
    case "closing-soon":
      return Date.parse(market.close_at);
    case "closing-late":
      return -Date.parse(market.close_at);
    case "yes":
    case "no": {
      if (market.market_type !== "binary" || pool === 0) return null;
      // The exact share, so 50.4% and 49.6% differ though both show as 50%.
      const side =
        sort === "yes" ? market.yes_pool_total : market.no_pool_total;
      return -(side / pool);
    }
  }
}

/**
 * A copy of `items` ordered by each one's market, or in its own order when
 * `sort` is null. Ties go to the newest market, then the lowest ID. Items whose
 * market is unknown come last, in their own order.
 */
export function sortByMarket<T>(
  items: readonly T[],
  sort: MarketSort | null,
  marketOf: (item: T) => SortableMarket | null | undefined,
): T[] {
  if (!sort) return [...items];
  const rows = items.map((item) => {
    const market = marketOf(item);
    return { item, market, key: market ? sortKey(market, sort) : null };
  });
  return rows
    .sort((a, b) => {
      if (!a.market || !b.market) return Number(!a.market) - Number(!b.market);
      if (a.key !== b.key) {
        if (a.key === null) return 1;
        if (b.key === null) return -1;
        return a.key - b.key;
      }
      return newestFirst(a.market, b.market);
    })
    .map(({ item }) => item);
}

function newestFirst(a: SortableMarket, b: SortableMarket) {
  return (
    Date.parse(b.created_at) - Date.parse(a.created_at) ||
    a.id.localeCompare(b.id)
  );
}

export function popularThenNewest<T extends SortableMarket>(
  openMarkets: readonly T[],
): T[] {
  const pool = (market: SortableMarket) =>
    market.yes_pool_total + market.no_pool_total;
  const ranked = [...openMarkets].sort(
    (a, b) => pool(b) - pool(a) || newestFirst(a, b),
  );
  return [...ranked.slice(0, 6), ...ranked.slice(6).sort(newestFirst)];
}

export function sortMarkets<T extends SortableMarket>(
  markets: readonly T[],
  sort: MarketSort | null,
): T[] {
  return sortByMarket(markets, sort, (market) => market);
}
