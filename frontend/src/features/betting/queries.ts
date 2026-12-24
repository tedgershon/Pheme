import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";

export const betsForMarketQuery = (
  marketId: string,
  params?: api.ListBetsParams,
) =>
  queryOptions({
    queryKey: queryKeys.bets.forMarket(marketId, params),
    queryFn: ({ signal }) =>
      api.listBetsForMarket(marketId, params, { signal }),
    staleTime: STALE.BETS,
  });
