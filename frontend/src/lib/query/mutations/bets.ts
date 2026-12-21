import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { Market, UserProfile } from "@/lib/types";
import { invalidateAfterBet } from "../invalidators";
import { queryKeys } from "../keys";
import {
  beginCacheWrite,
  type CacheWrites,
  commitWrites,
  rollbackWrites,
} from "../optimistic";

type BetVars = { side: "YES" | "NO"; amount: number };

/** The usePlaceBet options, separate so tests can run them without React. */
export function placeBetOptions(qc: QueryClient, marketId: string) {
  return {
    mutationFn: (vars: BetVars) => api.placeBet(marketId, vars),
    // The pool and balance move at once; a failure takes back only this bet.
    onMutate: async (vars: BetVars): Promise<CacheWrites> => ({
      writes: [
        await beginCacheWrite<Market>(
          qc,
          queryKeys.markets.detail(marketId),
          (m) =>
            vars.side === "YES"
              ? { yes_pool_total: m.yes_pool_total + vars.amount }
              : { no_pool_total: m.no_pool_total + vars.amount },
        ),
        await beginCacheWrite<UserProfile>(qc, queryKeys.me, (u) => ({
          tartan_coin_balance: u.tartan_coin_balance - vars.amount,
        })),
      ],
    }),
    onSuccess: (_d: unknown, _v: BetVars, ctx: CacheWrites | undefined) =>
      commitWrites(ctx),
    onError: (_e: unknown, _v: BetVars, ctx: CacheWrites | undefined) =>
      rollbackWrites(ctx),
    onSettled: () => invalidateAfterBet(qc, marketId),
  };
}

// binary YES/NO bet, optimistic pool + balance bump so the UI is instant
export function usePlaceBet(marketId: string) {
  const qc = useQueryClient();
  return useMutation(placeBetOptions(qc, marketId));
}
