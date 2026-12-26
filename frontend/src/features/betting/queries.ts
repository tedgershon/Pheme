import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";

const RECENT_BETS_WINDOW: api.ListBetsParams = { limit: 50 };

export const betsForMarketQuery = (
  marketId: string,
  params = RECENT_BETS_WINDOW,
) =>
  queryOptions({
    queryKey: queryKeys.bets.forMarket(marketId, params),
    queryFn: ({ signal }) =>
      api.listBetsForMarket(marketId, params, { signal }),
    staleTime: STALE.BETS,
  });
