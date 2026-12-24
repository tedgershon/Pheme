import type { Bet, MarketOption, PricePoint } from "@/lib/types";

export function buildPriceHistory(bets: Bet[]): PricePoint[] {
  if (bets.length === 0) return [];

  const sorted = [...bets].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  let yes = 0;
  let no = 0;
  const points: PricePoint[] = [];

  for (const bet of sorted) {
    if (bet.side === "YES") yes += bet.amount;
    else no += bet.amount;
    const total = yes + no;
    points.push({
      timestamp: bet.created_at,
      probability: total > 0 ? Math.round((yes / total) * 100) : 50,
    });
  }

  return points;
}

export interface MultiOptionDataPoint {
  timestamp: string;
  [optionId: string]: number | string;
}

export function buildMultiOptionPriceHistory(
  options: MarketOption[],
  bets: Bet[],
): MultiOptionDataPoint[] {
  if (bets.length === 0) return [];

  const sorted = [...bets].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  const pools: Record<string, number> = {};
  for (const opt of options) {
    pools[opt.id] = 0;
  }

  const points: MultiOptionDataPoint[] = [];

  for (const bet of sorted) {
    if (!bet.option_id) continue;
    pools[bet.option_id] = (pools[bet.option_id] || 0) + bet.amount;
    const totalPool = Object.values(pools).reduce((s, v) => s + v, 0);

    const point: MultiOptionDataPoint = { timestamp: bet.created_at };
    for (const opt of options) {
      point[opt.id] =
        totalPool > 0 ? Math.round((pools[opt.id] / totalPool) * 100) : 0;
    }
    points.push(point);
  }

  return points;
}
