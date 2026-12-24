import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import {
  invalidateAfterAdminResolution,
  invalidateAfterResolution,
} from "@/lib/query/invalidators";
import type { ResolvedOutcome } from "@/lib/types";

export function useAdminResolveMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; outcome: ResolvedOutcome }) =>
      api.adminResolveMarket(vars.marketId, { outcome: vars.outcome }),
    // Also on failure: a concurrent admin may already have settled the market.
    onSettled: (_d, _e, vars) =>
      invalidateAfterAdminResolution(qc, vars.marketId),
  });
}

export function useProposeOverdueResolution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      marketId: string;
      outcome: "YES" | "NO";
      evidence: string;
    }) =>
      api.proposeOverdueResolution(vars.marketId, vars.outcome, vars.evidence),
    onSettled: (_data, _error, vars) =>
      invalidateAfterResolution(qc, vars.marketId),
  });
}
