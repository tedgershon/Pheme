import {
  mutationOptions,
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterClaim } from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import {
  beginCacheWrite,
  type CacheWrite,
  sendInOrder,
} from "@/lib/query/optimistic";
import type { UserProfile } from "@/lib/types";

type AccountWrite = { me: CacheWrite<UserProfile> };

export function claimDailyOptions(qc: QueryClient) {
  return mutationOptions({
    // After any bet or claim started earlier: its new balance then includes
    // their stakes, and no stake still pending is in it.
    mutationFn: () => sendInOrder(qc, "wallet", () => api.claimDaily()),
    // Nothing shows before the answer. The write is opened here so that the
    // result keeps any change still pending on top of it, and is dropped if
    // the session changes first.
    onMutate: async (): Promise<AccountWrite> => ({
      me: await beginCacheWrite<UserProfile>(qc, queryKeys.me),
    }),
    // The new balance and claimed state show at once, so the banner and popup
    // close; the refetch brings the rest of the account.
    onSuccess: (res, _v, ctx) => {
      ctx?.me.commit(() => ({
        tartan_coin_balance: res.new_balance,
        claimed_today: true,
        claim_eligible: false,
      }));
    },
    onError: (_error, _vars, ctx) => ctx?.me.rollback(),
    onSettled: () => invalidateAfterClaim(qc),
  });
}

export function useClaimDaily() {
  const qc = useQueryClient();
  return useMutation(claimDailyOptions(qc));
}
