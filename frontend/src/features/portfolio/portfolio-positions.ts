import { sortByMarket } from "@/features/markets/market-sort";
import type { PositionFilters } from "@/lib/filter-paths";
import type { Bet, BetSide, MarketStatus, PositionMarket } from "@/lib/types";

interface PositionStake {
  side: BetSide | null;
  optionId?: string | null;
  amount: number;
}

export interface PortfolioPosition {
  marketId: string;
  slug?: string | null;
  title?: string | null;
  status?: MarketStatus | null;
  /** The whole market, unlike `stakes`. Absent when it cannot be read. */
  market?: PositionMarket | null;
  stakes: Map<string, PositionStake>;
}

/** The portfolio endpoint returns bets newest first. Keep each market at its latest bet. */
export function summarizePositions(bets: Bet[], userId: string) {
  const positions = new Map<string, PortfolioPosition>();
  for (const bet of bets) {
    if (bet.user_id !== userId) continue;

    let position = positions.get(bet.market_id);
    if (!position) {
      position = {
        marketId: bet.market_id,
        slug: bet.market_slug,
        title: bet.market_title,
        status: bet.market_status,
        market: bet.market,
        stakes: new Map(),
      };
      positions.set(bet.market_id, position);
    }

    const key = bet.option_id ?? bet.side ?? "unknown";
    const stake = position.stakes.get(key);
    if (stake) stake.amount += bet.amount;
    else {
      position.stakes.set(key, {
        side: bet.side,
        optionId: bet.option_id,
        amount: bet.amount,
      });
    }
  }
  return [...positions.values()];
}

/**
 * Open until the market settles, so also while it is closed to bets or
 * disputed. Null when the market's status is unknown.
 */
export function isOpenPosition(position: PortfolioPosition): boolean | null {
  return position.status == null ? null : position.status !== "resolved";
}

/** Positions whose market status confirms that their stakes are unsettled. */
export function unsettledPositions(positions: PortfolioPosition[]) {
  return positions.filter((position) => isOpenPosition(position) === true);
}

/**
 * The positions that match, in the chosen order. One whose market details are
 * unknown never matches a topic or status, and sorts last.
 */
export function filterPositions(
  positions: PortfolioPosition[],
  { topic, status, sort }: PositionFilters,
) {
  const matching = positions.filter(
    (position) =>
      (!topic || position.market?.categories.includes(topic)) &&
      (status === "all" || isOpenPosition(position) === (status === "open")),
  );
  return sortByMarket(matching, sort, (position) => position.market);
}
