import type { Market } from "@/lib/types";

// Parimutuel yes-probability derived from pool totals
// TODO: later, consider taking into account the fee charged if we're reflecting payout
export function getMarketProbability(
  market: Pick<Market, "yes_pool_total" | "no_pool_total">,
): number {
  const total = market.yes_pool_total + market.no_pool_total;
  if (total === 0) return 50;
  return Math.round((market.yes_pool_total / total) * 100);
}

/** Total coins staked: the Yes/No pools, or every option's pool. */
export function getMarketPool(
  market: Pick<
    Market,
    "market_type" | "yes_pool_total" | "no_pool_total" | "options"
  >,
): number {
  if (market.market_type === "multichoice") {
    return (market.options ?? []).reduce((sum, o) => sum + o.pool_total, 0);
  }
  return market.yes_pool_total + market.no_pool_total;
}

// The backend closes a market lazily, so `status` can stay "open" after
// `close_at` has passed; `place_bet` refuses a bet in that window.
export function isMarketOpen(
  market: Pick<Market, "status" | "close_at">,
): boolean {
  if (market.status !== "open") return false;
  return new Date(market.close_at).getTime() > Date.now();
}
