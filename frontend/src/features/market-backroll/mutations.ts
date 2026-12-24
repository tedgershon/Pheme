import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterBackroll } from "@/lib/query/invalidators";
import { sendInOrder } from "@/lib/query/optimistic";
import type { BackrollRequest } from "@/lib/types";

type BackrollVars = { marketId: string; body: BackrollRequest };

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
