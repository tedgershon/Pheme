import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

export const resolutionMarketsQuery = () =>
  queryOptions({
    queryKey: queryKeys.markets.resolutions,
    queryFn: ({ signal }) => api.listResolutionMarkets({ signal }),
    staleTime: STALE.MARKETS_LIST,
  });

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

export const disputeQuery = (marketId: string) =>
  queryOptions({
    queryKey: queryKeys.disputes.detail(marketId),
    queryFn: ({ signal }) => api.getDispute(marketId, { signal }),
    staleTime: STALE.VOTES,
  });

export const disputeSubmissionsQuery = (marketId: string) =>
  queryOptions({
    queryKey: queryKeys.disputes.submissions(marketId),
    queryFn: ({ signal }) =>
      api.listDisputeSubmissions(marketId, {}, { signal }),
    staleTime: STALE.VOTES,
  });

// Signed-in only; session changes reset the cache, so the key needs no user id.
export const disputeEligibilityQuery = (marketId: string) =>
  queryOptions({
    queryKey: queryKeys.disputes.eligibility(marketId),
    queryFn: ({ signal }) => api.getDisputeEligibility(marketId, { signal }),
    staleTime: STALE.VOTES,
  });

export const disputeVoteTallyQuery = (marketId: string) =>
  queryOptions({
    queryKey: queryKeys.disputes.votes(marketId),
    queryFn: ({ signal }) => api.getDisputeVoteTally(marketId, { signal }),
    staleTime: STALE.VOTES,
  });

export const communityVoteTallyQuery = (marketId: string) =>
  queryOptions({
    queryKey: queryKeys.communityVotes(marketId),
    queryFn: ({ signal }) => api.getCommunityVoteTally(marketId, { signal }),
    staleTime: STALE.VOTES,
  });
