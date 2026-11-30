import type { BackrollResponse, Market } from "@/lib/types";

/** The result of a market's one successful admin backroll. */
export interface BackrollRecord {
  betsCancelled: number;
  totalRefunded: number;
  cutoffAt: string;
}

/** The stored backroll on a market row, or null if it has not been backrolled. */
export function marketBackroll(
  market: Pick<
    Market,
    | "backrolled_at"
    | "backroll_cutoff_at"
    | "backroll_bets_cancelled"
    | "backroll_total_refunded"
  >,
): BackrollRecord | null {
  if (!market.backrolled_at) return null;
  return {
    betsCancelled: market.backroll_bets_cancelled ?? 0,
    totalRefunded: market.backroll_total_refunded ?? 0,
    cutoffAt: market.backroll_cutoff_at ?? market.backrolled_at,
  };
}

export function responseBackroll(result: BackrollResponse): BackrollRecord {
  return {
    betsCancelled: result.bets_cancelled,
    totalRefunded: result.total_refunded,
    cutoffAt: result.new_close_at,
  };
}

export function backrollSummary(record: BackrollRecord): string {
  return `Backroll complete: ${record.betsCancelled} bet(s) cancelled, ${record.totalRefunded} Tartan Coin(s) refunded.`;
}
