import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import {
  invalidateAfterCommunityVote,
  invalidateAfterDispute,
  invalidateAfterDisputeVote,
  invalidateAfterResolution,
} from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import { beginCacheWrite, type CacheWrite } from "@/lib/query/optimistic";
import type { BetSide, Market, ResolveMarketResponse } from "@/lib/types";

type MarketWrite = { market: CacheWrite<Market> };

export function useResolveMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; outcome: BetSide }) =>
      api.resolveMarket(vars.marketId, { outcome: vars.outcome }),
    onMutate: async (vars): Promise<MarketWrite> => {
      const proposedAt = new Date().toISOString();
      return {
        market: await beginCacheWrite<Market>(
          qc,
          queryKeys.markets.detail(vars.marketId),
          () => ({
            status: "pending_resolution",
            proposed_outcome: vars.outcome,
            proposed_at: proposedAt,
          }),
        ),
      };
    },
    onSuccess: (res: ResolveMarketResponse, _vars, ctx) => {
      ctx?.market.commit((m) => ({
        status: res.status ?? m.status,
        proposed_outcome: res.proposed_outcome ?? m.proposed_outcome,
        dispute_deadline: res.dispute_deadline ?? m.dispute_deadline,
      }));
    },
    onError: (_e, _v, ctx) => ctx?.market.rollback(),
    onSettled: (_d, _e, vars) => invalidateAfterResolution(qc, vars.marketId),
  });
}

export function useStartCommunityResolution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (marketId: string) => api.startCommunityResolution(marketId),
    onSuccess: (market) => {
      qc.setQueryData(queryKeys.markets.detail(market.id), market);
    },
    onSettled: (_d, _e, marketId) => invalidateAfterResolution(qc, marketId),
  });
}

export function useDisputeMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; explanation: string }) =>
      api.fileDispute(vars.marketId, { explanation: vars.explanation }),
    onMutate: async (vars): Promise<MarketWrite> => ({
      market: await beginCacheWrite<Market>(
        qc,
        queryKeys.markets.detail(vars.marketId),
        () => ({ status: "disputed" }),
      ),
    }),
    onSuccess: (res, _vars, ctx) => {
      ctx?.market.commit(() => ({
        status: "disputed",
        // Later submissions join the case; they never change its metadata.
        ...(res.opened_case && {
          disputed_at: res.created_at,
          disputed_by: res.submitter_id,
        }),
        voting_ends_at: res.voting_deadline,
      }));
    },
    onError: (_e, _v, ctx) => ctx?.market.rollback(),
    onSettled: (_d, _e, vars) => invalidateAfterDispute(qc, vars.marketId),
  });
}

export function useCastDisputeVote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; vote: BetSide }) =>
      api.castDisputeVote(vars.marketId, { vote: vars.vote }),
    onSettled: (_d, _e, vars) => invalidateAfterDisputeVote(qc, vars.marketId),
  });
}

export function useCastCommunityVote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; vote: BetSide }) =>
      api.castCommunityVote(vars.marketId, { vote: vars.vote }),
    onSettled: (_d, _e, vars) =>
      invalidateAfterCommunityVote(qc, vars.marketId),
  });
}
