import type { UserProfile } from "@/lib/types";

/** The backend's daily claim rules (`check_claim_eligibility`). */
export const DAILY_CLAIM_CAP = 5000;
export const DAILY_CLAIM_FULL = 1000;

/**
 * What the daily claim offers right now. `available` is the only state with a
 * claim to make; every other state disables the claim action.
 */
export type DailyClaimState =
  | { kind: "available"; amount: number }
  | { kind: "claimed" }
  | { kind: "cap"; spendForFullClaim: number }
  | { kind: "unavailable" };

type ClaimFields = Pick<
  UserProfile,
  | "claimed_today"
  | "claim_eligible"
  | "claim_amount"
  | "above_cap"
  | "tartan_coin_balance"
>;

/**
 * Reads the claim state from GET /auth/me. A used claim comes first, so a
 * claimed day never suggests another claim today, even at the cap.
 */
export function dailyClaimState(user: ClaimFields): DailyClaimState {
  if (user.claimed_today) return { kind: "claimed" };
  if (user.above_cap || user.tartan_coin_balance >= DAILY_CLAIM_CAP) {
    return {
      kind: "cap",
      // Room for a full claim means a balance of at most cap - full.
      spendForFullClaim: Math.ceil(
        user.tartan_coin_balance - (DAILY_CLAIM_CAP - DAILY_CLAIM_FULL),
      ),
    };
  }
  if (user.claim_eligible && user.claim_amount > 0) {
    return { kind: "available", amount: user.claim_amount };
  }
  return { kind: "unavailable" };
}

export const CAP_REACHED_MESSAGE =
  "Balance is at or above the 5,000 coin daily claim cap.";

/** How much to spend before a full claim fits under the cap. */
export function spendForFullClaimMessage(spend: number): string {
  return `Spend ${spend.toLocaleString()} Tartan Coins to claim the full ${DAILY_CLAIM_FULL.toLocaleString()}.`;
}
