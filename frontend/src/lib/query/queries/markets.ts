import { type QueryClient, queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { Market } from "@/lib/types";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

// all market-scoped read queries live here, same file so a reader can see the
// whole markets surface at a glance

export const marketsQuery = (params?: api.ListMarketsParams) =>
  queryOptions({
    queryKey: queryKeys.markets.list(params),
    queryFn: ({ signal }) => api.listMarkets(params, { signal }),
    staleTime: STALE.MARKETS_LIST,
  });

const FULL_LIST_PAGE_SIZE = 100;

/**
 * Every listed market in a topic (null for all), newest first. The Markets
 * page sorts and counts whole sections, so one page of results is not enough.
 */
export const fullMarketsQuery = (category: string | null) =>
  queryOptions({
    queryKey: queryKeys.markets.fullList(category),
    queryFn: async ({ signal }) => {
      // Keyed by ID: a market added between requests shifts the next page.
      const markets = new Map<string, Market>();
      for (let offset = 0; ; offset += FULL_LIST_PAGE_SIZE) {
        const page = await api.listMarkets(
          {
            ...(category ? { category } : {}),
            limit: FULL_LIST_PAGE_SIZE,
            offset,
          },
          { signal },
        );
        for (const market of page) markets.set(market.id, market);
        if (page.length < FULL_LIST_PAGE_SIZE) return [...markets.values()];
      }
    },
    staleTime: STALE.MARKETS_LIST,
  });

export const marketQuery = (id: string) =>
  queryOptions({
    queryKey: queryKeys.markets.detail(id),
    queryFn: ({ signal }) => api.getMarket(id, { signal }),
    staleTime: STALE.MARKET_DETAIL,
  });

/**
 * The ID of the market a slug names (#138). The market fetched to find it
 * fills marketQuery(id), so the page that reads it next needs no second
 * request. Market pages use the ID for every other query and mutation, so the
 * existing keys and invalidators keep working. A slug always names the same
 * market, so the answer stays fresh until a session change resets it.
 */
export const marketIdForSlugQuery = (qc: QueryClient, slug: string) =>
  queryOptions({
    queryKey: queryKeys.marketIdForSlug(slug),
    queryFn: async ({ signal }) => {
      const market = await api.getMarket(slug, { signal });
      qc.setQueryData(queryKeys.markets.detail(market.id), market);
      return market.id;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

export const hotMarketsQuery = (limit?: number) =>
  queryOptions({
    queryKey: queryKeys.markets.hot(limit),
    queryFn: () => api.getHotMarkets(limit),
    staleTime: STALE.MARKETS_LIST,
  });

export const trendingMarketsQuery = (limit?: number) =>
  queryOptions({
    queryKey: queryKeys.markets.trending(limit),
    queryFn: () => api.getTrendingMarkets(limit),
    staleTime: STALE.MARKETS_LIST,
  });

export const topMarketsQuery = (limit?: number) =>
  queryOptions({
    queryKey: queryKeys.markets.top(limit),
    queryFn: () => api.getTopMarkets(limit),
    staleTime: STALE.MARKETS_LIST,
  });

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
