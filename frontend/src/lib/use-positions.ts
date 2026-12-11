import { useQueries, useQuery } from "@tanstack/react-query";
import { summarizePositions } from "@/lib/portfolio-positions";
import { marketQuery } from "@/lib/query/queries/markets";
import { portfolioQuery } from "@/lib/query/queries/portfolio";

/** All of the user's positions, most recent bet first, with their markets. */
export function usePositions(userId: string) {
  const portfolio = useQuery(portfolioQuery());
  const summary = portfolio.data && summarizePositions(portfolio.data, userId);
  // An older API sends no market with each bet, so look those up by ID.
  const missing =
    summary?.filter((position) => !position.market).map((p) => p.marketId) ??
    [];
  const lookups = useQueries({
    queries: missing.map((id) => marketQuery(id)),
  });
  const found = new Map(missing.map((id, index) => [id, lookups[index].data]));

  return {
    positions: summary?.map((position) => {
      const market = position.market ?? found.get(position.marketId);
      return market
        ? {
            ...position,
            market,
            slug: market.slug,
            title: market.title,
            status: market.status,
          }
        : position;
    }),
    isPending: portfolio.isPending,
    marketsPending: lookups.some((lookup) => lookup.isPending),
  };
}
