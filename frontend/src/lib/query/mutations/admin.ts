import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import type {
  BackrollRequest,
  DirectoryUser,
  ResolvedOutcome,
  ReviewMarketRequest,
} from "@/lib/types";
import {
  invalidateAfterAdminResolution,
  invalidateAfterAdminReview,
  invalidateAfterBackroll,
  invalidateAfterResolution,
  invalidateAfterUserRoleUpdate,
} from "../invalidators";
import { queryKeys } from "../keys";
import { sendInOrder } from "../optimistic";

export function useReviewMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; body: ReviewMarketRequest }) =>
      api.reviewMarket(vars.marketId, vars.body),
    onSettled: () => invalidateAfterAdminReview(qc),
  });
}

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

type BackrollVars = { marketId: string; body: BackrollRequest };

/** The useBackrollMarket options, separate so tests can run them without React. */
export function backrollMarketOptions(qc: QueryClient) {
  return {
    mutationFn: (vars: BackrollVars) =>
      sendInOrder(qc, "wallet", () =>
        api.backrollMarket(vars.marketId, vars.body),
      ),
    // Also on failure: another admin may already have backrolled the market.
    onSettled: (_d: unknown, _e: unknown, vars: BackrollVars) =>
      invalidateAfterBackroll(qc, vars.marketId),
  };
}

export function useBackrollMarket() {
  const qc = useQueryClient();
  return useMutation(backrollMarketOptions(qc));
}

export function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { userId: string; role: string }) =>
      api.updateUserRole(vars.userId, vars.role),
    // Show the new role in every loaded directory at once; the refetch that
    // follows keeps the active filter and order.
    onSuccess: (updated) => {
      qc.setQueriesData<DirectoryUser[]>(
        { queryKey: queryKeys.admin.usersAll },
        (users) =>
          users?.map((u) =>
            u.id === updated.id ? { ...u, role: updated.role } : u,
          ),
      );
    },
    onSettled: () => invalidateAfterUserRoleUpdate(qc),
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
