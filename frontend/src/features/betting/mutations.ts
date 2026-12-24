import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterBet } from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import {
  beginCacheWrite,
  type CacheWrite,
  sendInOrder,
} from "@/lib/query/optimistic";
import type { Market, PlaceBetResponse, UserProfile } from "@/lib/types";

type BetVars = { side: "YES" | "NO"; amount: number };

type BetWrites = { market: CacheWrite<Market>; me: CacheWrite<UserProfile> };

export function placeBetOptions(qc: QueryClient, marketId: string) {
  return {
    // After any bet or daily claim started earlier, so the balances their
    // responses state arrive in the order the server computed them.
    mutationFn: (vars: BetVars) =>
      sendInOrder(qc, "wallet", () => api.placeBet(marketId, vars)),
    // The pool and balance move at once; a failure takes back only this bet.
    onMutate: async (vars: BetVars): Promise<BetWrites> => ({
      market: await beginCacheWrite<Market>(
        qc,
        queryKeys.markets.detail(marketId),
        (m) =>
          vars.side === "YES"
            ? { yes_pool_total: m.yes_pool_total + vars.amount }
            : { no_pool_total: m.no_pool_total + vars.amount },
      ),
      me: await beginCacheWrite<UserProfile>(qc, queryKeys.me, (u) => ({
        tartan_coin_balance: u.tartan_coin_balance - vars.amount,
      })),
    }),
    // The balance the server states after the bet, which stays right even if
    // a refetch ended the stake's change before this answer arrived.
    onSuccess: (
      res: PlaceBetResponse,
      _v: BetVars,
      ctx: BetWrites | undefined,
    ) => {
      ctx?.market.commit();
      ctx?.me.commit(() => ({ tartan_coin_balance: res.new_balance }));
    },
    onError: (_e: unknown, _v: BetVars, ctx: BetWrites | undefined) => {
      ctx?.market.rollback();
      ctx?.me.rollback();
    },
    onSettled: () => invalidateAfterBet(qc, marketId),
  };
}

export function usePlaceBet(marketId: string) {
  const qc = useQueryClient();
  return useMutation(placeBetOptions(qc, marketId));
}
