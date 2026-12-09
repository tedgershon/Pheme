import { describe, expect, it } from "vitest";
import {
  CAP_REACHED_MESSAGE,
  dailyClaimState,
  spendForFullClaimMessage,
} from "../daily-claim";

/** GET /auth/me's claim fields as `check_claim_eligibility` computes them. */
function account(balance: number, claimedToday = false) {
  const cap = 5000;
  const eligible = !claimedToday && balance < cap;
  return {
    tartan_coin_balance: balance,
    claimed_today: claimedToday,
    claim_eligible: eligible,
    claim_amount: eligible ? Math.min(1000, cap - balance) : 0,
    above_cap: balance >= cap,
  };
}

describe("the daily claim state", () => {
  it("offers the full 1,000 with room under the cap", () => {
    expect(dailyClaimState(account(500))).toEqual({
      kind: "available",
      amount: 1000,
    });
    expect(dailyClaimState(account(4000))).toEqual({
      kind: "available",
      amount: 1000,
    });
  });

  it("offers a partial claim just below the cap", () => {
    expect(dailyClaimState(account(4800))).toEqual({
      kind: "available",
      amount: 200,
    });
  });

  it("at the cap, asks for enough spending to fit a full claim", () => {
    const atCap = dailyClaimState(account(5000));
    expect(atCap).toEqual({ kind: "cap", spendForFullClaim: 1000 });
    const above = dailyClaimState(account(5200));
    expect(above).toEqual({ kind: "cap", spendForFullClaim: 1200 });
    expect(CAP_REACHED_MESSAGE).toBe(
      "Balance is at or above the 5,000 coin daily claim cap.",
    );
    expect(spendForFullClaimMessage(1000)).toBe(
      "Spend 1,000 Tartan Coins to claim the full 1,000.",
    );
    expect(spendForFullClaimMessage(1200)).toBe(
      "Spend 1,200 Tartan Coins to claim the full 1,000.",
    );
  });

  it("rounds a fractional balance up to a spend that makes room", () => {
    expect(dailyClaimState(account(5000.5))).toEqual({
      kind: "cap",
      spendForFullClaim: 1001,
    });
  });

  it("never suggests another claim on a day already claimed, even at the cap", () => {
    expect(dailyClaimState(account(800, true))).toEqual({ kind: "claimed" });
    expect(dailyClaimState(account(5200, true))).toEqual({ kind: "claimed" });
  });

  it("is unavailable, not a zero-coin claim, when the server offers nothing", () => {
    expect(dailyClaimState({ ...account(500), claim_eligible: false })).toEqual(
      { kind: "unavailable" },
    );
    expect(dailyClaimState({ ...account(500), claim_amount: 0 })).toEqual({
      kind: "unavailable",
    });
  });
});
