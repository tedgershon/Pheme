import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import { type DailyClaimState, dailyClaimState } from "./daily-claim";

/**
 * Today's daily claim state for the signed-in account. The demo shell and a
 * session still loading have nothing to claim.
 */
export function useDailyClaimState(): DailyClaimState {
  const { isDemo, isLoading } = useSession();
  const { user } = useMe();
  if (isLoading || isDemo) return { kind: "unavailable" };
  return dailyClaimState(user);
}

/** True when today's daily coins can still be claimed. */
export function useCanClaim() {
  return useDailyClaimState().kind === "available";
}
