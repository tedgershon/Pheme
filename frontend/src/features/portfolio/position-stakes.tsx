import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { getMarketProbability } from "@/features/markets/market-model";
import type { PortfolioPosition } from "./portfolio-positions";

export function PositionStakes({
  position,
  showProbability = false,
}: {
  position: PortfolioPosition;
  showProbability?: boolean;
}) {
  const { market } = position;
  const yesProbability =
    market && showProbability ? getMarketProbability(market) : null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {[...position.stakes]
        .sort(([a], [b]) => Number(b === "YES") - Number(a === "YES"))
        .map(([key, stake]) => {
          const label = stake.optionId
            ? (market?.options?.find((option) => option.id === stake.optionId)
                ?.label ?? "Option")
            : (stake.side ?? "Stake");
          return (
            <span
              key={key}
              className="inline-flex items-center gap-1 text-sm font-medium tabular-nums"
            >
              <Badge
                variant="outline"
                className={
                  stake.side === "YES"
                    ? "border-success/40 text-success"
                    : stake.side === "NO"
                      ? "border-danger/40 text-danger"
                      : undefined
                }
              >
                {label}
              </Badge>
              <TartanCoin size={16} />
              {stake.amount.toLocaleString()}
              {showProbability && stake.side && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  {yesProbability === null
                    ? "Probability unavailable"
                    : `${stake.side === "YES" ? yesProbability : 100 - yesProbability}% chance`}
                </span>
              )}
            </span>
          );
        })}
    </div>
  );
}
