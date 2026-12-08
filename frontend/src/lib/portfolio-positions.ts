import type { Bet, BetSide, MarketStatus } from "@/lib/types";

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
