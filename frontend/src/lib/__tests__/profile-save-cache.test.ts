import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../query/keys";
import { updateProfileOptions } from "../query/mutations/auth";
import { meQuery } from "../query/queries/auth";
import { GUEST_USER } from "../SessionProvider";
import type { UserProfile } from "../types";

const api = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  updateProfile: api.updateProfile,
  getMe: api.getMe,
}));

afterEach(() => vi.clearAllMocks());

/** An account that used today's claim, as GET /auth/me reports it. */
const CLAIMED: UserProfile = {
  ...GUEST_USER,
  id: "member",
  username: "member",
  display_name: "Before",
  tartan_coin_balance: 1800,
  claimed_today: true,
  claim_eligible: false,
  claim_amount: 0,
  above_cap: false,
  current_streak: 4,
  longest_streak: 9,
};

/** PATCH /auth/profile's response: the row plus the schema's defaults. */
const PATCH_RESPONSE: UserProfile = {
  ...CLAIMED,
  display_name: "After",
  claimed_today: false,
  claim_eligible: true,
  claim_amount: 1000,
  current_streak: null,
  longest_streak: null,
};

const ACCOUNT_FIELDS = [
  "tartan_coin_balance",
  "claimed_today",
  "claim_eligible",
  "claim_amount",
  "above_cap",
  "current_streak",
  "longest_streak",
] as const;

function accountFields(user: UserProfile | undefined) {
  return Object.fromEntries(ACCOUNT_FIELDS.map((f) => [f, user?.[f]]));
}

describe("saving the profile", () => {
  it("keeps the wallet, claim and streak fields through the save and refetch", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, CLAIMED);
    // An active observer, like the session gate, so the save's invalidation refetches.
    const me = new QueryObserver(qc, { ...meQuery(), staleTime: Infinity });
    const seen: UserProfile[] = [];
    const unsubscribe = me.subscribe((result) => {
      if (result.data) seen.push(result.data);
    });

    let releaseRefetch: (user: UserProfile) => void = () => {};
    api.getMe.mockReturnValue(
      new Promise<UserProfile>((resolve) => {
        releaseRefetch = resolve;
      }),
    );
    api.updateProfile.mockResolvedValue(PATCH_RESPONSE);

    const save = new MutationObserver(qc, updateProfileOptions(qc));
    const saved = save.mutate({ display_name: "After" });
    await vi.waitFor(() => expect(api.getMe).toHaveBeenCalledTimes(1));

    // The refetch is still open: the saved name shows, the account does not move.
    const during = qc.getQueryData<UserProfile>(queryKeys.me);
    expect(during?.display_name).toBe("After");
    expect(accountFields(during)).toEqual(accountFields(CLAIMED));

    releaseRefetch({ ...CLAIMED, display_name: "After" });
    await saved;
    await vi.waitFor(() => expect(qc.isFetching()).toBe(0));

    const after = qc.getQueryData<UserProfile>(queryKeys.me);
    expect(after?.display_name).toBe("After");
    expect(accountFields(after)).toEqual(accountFields(CLAIMED));
    // No intermediate render ever looked eligible.
    for (const user of seen) {
      expect(accountFields(user)).toEqual(accountFields(CLAIMED));
    }
    unsubscribe();
  });

  it("copies only the fields it sent, as the server saved them", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, CLAIMED);
    api.updateProfile.mockResolvedValue({
      ...PATCH_RESPONSE,
      display_name: "Trimmed",
      avatar_url: "https://example.test/other.png",
    });

    await new MutationObserver(qc, updateProfileOptions(qc)).mutate({
      display_name: "  Trimmed  ",
    });

    const after = qc.getQueryData<UserProfile>(queryKeys.me);
    expect(after?.display_name).toBe("Trimmed");
    expect(after?.avatar_url).toBe(CLAIMED.avatar_url);
    expect(accountFields(after)).toEqual(accountFields(CLAIMED));
  });

  it("never seeds an empty account cache from the save's response", async () => {
    const qc = new QueryClient();
    api.updateProfile.mockResolvedValue(PATCH_RESPONSE);

    await new MutationObserver(qc, updateProfileOptions(qc)).mutate({
      display_name: "After",
    });

    expect(qc.getQueryData(queryKeys.me)).toBeUndefined();
  });

  it("restores the account if the save fails", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, CLAIMED);
    api.updateProfile.mockRejectedValue(new Error("offline"));

    await expect(
      new MutationObserver(qc, updateProfileOptions(qc)).mutate({
        display_name: "After",
      }),
    ).rejects.toThrow("offline");

    expect(qc.getQueryData(queryKeys.me)).toEqual(CLAIMED);
  });
});
