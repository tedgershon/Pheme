import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../query/keys";
import {
  completeProfileSetupOptions,
  mergeSavedProfileFields,
  updateProfileOptions,
} from "../query/mutations/auth";
import { meQuery } from "../query/queries/auth";
import { GUEST_USER } from "../SessionProvider";
import type { ProfileSaveResult, UserProfile } from "../types";

const api = vi.hoisted(() => ({
  createProfile: vi.fn(),
  updateProfile: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  createProfile: api.createProfile,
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

/**
 * A save's response as the API sent it before #222: the row plus the schema's
 * defaults. The client must stay safe if such a server answers.
 */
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

/** A save's response today: the stored profile and nothing the account computes. */
function saveResult(
  changes: Partial<ProfileSaveResult> = {},
): ProfileSaveResult {
  const {
    avatar_revision: _avatarRevision,
    tartan_coin_balance: _balance,
    claimed_today: _claimed,
    claim_eligible: _eligible,
    claim_amount: _amount,
    above_cap: _cap,
    current_streak: _current,
    longest_streak: _longest,
    ...stored
  } = CLAIMED;
  return { ...stored, ...changes };
}

/** A claimed account and one at the 5,000 cap, as GET /auth/me reports each. */
const ACCOUNTS: Record<string, UserProfile> = {
  claimed: CLAIMED,
  capped: {
    ...CLAIMED,
    tartan_coin_balance: 5200,
    claimed_today: false,
    claim_eligible: false,
    claim_amount: 0,
    above_cap: true,
  },
};

describe("a save result is not the account snapshot", () => {
  it("is a different type that cannot be cached as the account", () => {
    const qc = new QueryClient();
    const saved = saveResult();

    // @ts-expect-error a save result lacks the wallet, claim and streak fields
    const asAccount: UserProfile = saved;
    // @ts-expect-error nor can it replace the cached account
    qc.setQueryData<UserProfile>(queryKeys.me, saved);
    // @ts-expect-error the merge copies saved profile fields, never the wallet
    mergeSavedProfileFields(CLAIMED, saved, ["tartan_coin_balance"]);
    // @ts-expect-error nor the claim status
    mergeSavedProfileFields(CLAIMED, saved, ["claim_eligible"]);

    // The snapshot is the other way round: it has every stored field.
    const asSave: ProfileSaveResult = CLAIMED;
    expect(asSave.id).toBe(asAccount.id);
  });

  it("carries none of the computed fields", () => {
    expect(Object.keys(saveResult()).sort()).toEqual(
      [
        "id",
        "andrew_id",
        "username",
        "display_name",
        "username_confirmed",
        "created_at",
        "role",
        "equipped_badges",
        "avatar_url",
      ].sort(),
    );
  });
});

describe.each(Object.entries(ACCOUNTS))("a %s account", (_name, account) => {
  it("keeps the claim, wallet and streak through a PATCH save and its refetch", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, account);
    const me = new QueryObserver(qc, { ...meQuery(), staleTime: Infinity });
    const seen: UserProfile[] = [];
    const unsubscribe = me.subscribe((result) => {
      if (result.data) seen.push(result.data);
    });
    api.getMe.mockResolvedValue({ ...account, display_name: "After" });
    api.updateProfile.mockResolvedValue(saveResult({ display_name: "After" }));

    await new MutationObserver(qc, updateProfileOptions(qc)).mutate({
      display_name: "After",
    });
    await vi.waitFor(() => expect(qc.isFetching()).toBe(0));

    const after = qc.getQueryData<UserProfile>(queryKeys.me);
    expect(after).toEqual({ ...account, display_name: "After" });
    for (const user of seen) {
      expect(accountFields(user)).toEqual(accountFields(account));
    }
    unsubscribe();
  });

  it("keeps the account through the first sign-in save and confirms the username", async () => {
    const unconfirmed = {
      ...account,
      username: "user1",
      username_confirmed: false,
    };
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, unconfirmed);
    let releaseRefetch: (user: UserProfile) => void = () => {};
    api.getMe.mockReturnValue(
      new Promise<UserProfile>((resolve) => {
        releaseRefetch = resolve;
      }),
    );
    api.createProfile.mockResolvedValue(
      saveResult({ username: "chosen", display_name: null }),
    );
    // An active observer so the save's invalidation refetches.
    const me = new QueryObserver(qc, { ...meQuery(), staleTime: Infinity });
    const unsubscribe = me.subscribe(() => {});

    const saved = new MutationObserver(
      qc,
      completeProfileSetupOptions(qc),
    ).mutate({ username: "chosen" });
    await vi.waitFor(() => expect(api.getMe).toHaveBeenCalledTimes(1));

    // The refetch is open: setup is confirmed, the account has not moved.
    const during = qc.getQueryData<UserProfile>(queryKeys.me);
    expect(during).toMatchObject({
      username: "chosen",
      display_name: null,
      username_confirmed: true,
    });
    expect(accountFields(during)).toEqual(accountFields(account));

    releaseRefetch({ ...account, username: "chosen", display_name: null });
    await saved;
    await vi.waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(accountFields(qc.getQueryData(queryKeys.me))).toEqual(
      accountFields(account),
    );
    unsubscribe();
  });

  it("saves a cleared display name as null and rolls the optimistic edit back on failure", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, account);
    api.updateProfile.mockResolvedValueOnce(saveResult({ display_name: null }));

    await new MutationObserver(qc, updateProfileOptions(qc)).mutate({
      display_name: null,
    });
    expect(qc.getQueryData<UserProfile>(queryKeys.me)).toEqual({
      ...account,
      display_name: null,
    });

    let failSave: (error: Error) => void = () => {};
    api.updateProfile.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failSave = reject;
      }),
    );
    qc.setQueryData(queryKeys.me, account);
    const failed = expect(
      new MutationObserver(qc, updateProfileOptions(qc)).mutate({
        display_name: "Never saved",
      }),
    ).rejects.toThrow("offline");
    await vi.waitFor(() =>
      expect(qc.getQueryData<UserProfile>(queryKeys.me)?.display_name).toBe(
        "Never saved",
      ),
    );
    failSave(new Error("offline"));
    await failed;
    expect(qc.getQueryData(queryKeys.me)).toEqual(account);
  });

  it("keeps the account when the save fails and the refetch then answers", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, account);
    const me = new QueryObserver(qc, { ...meQuery(), staleTime: Infinity });
    const unsubscribe = me.subscribe(() => {});
    api.getMe.mockResolvedValue(account);
    api.updateProfile.mockRejectedValue(new Error("username taken"));

    await expect(
      new MutationObserver(qc, updateProfileOptions(qc)).mutate({
        username: "taken",
      }),
    ).rejects.toThrow("username taken");
    await vi.waitFor(() => expect(qc.isFetching()).toBe(0));

    expect(qc.getQueryData(queryKeys.me)).toEqual(account);
    unsubscribe();
  });

  it("is not changed by a legacy save response that carries the claim defaults", async () => {
    const qc = new QueryClient();
    qc.setQueryData(queryKeys.me, account);
    api.updateProfile.mockResolvedValue(PATCH_RESPONSE);

    await new MutationObserver(qc, updateProfileOptions(qc)).mutate({
      display_name: "After",
    });

    expect(accountFields(qc.getQueryData(queryKeys.me))).toEqual(
      accountFields(account),
    );
  });
});

it("never seeds an empty account cache from the first sign-in save", async () => {
  const qc = new QueryClient();
  api.createProfile.mockResolvedValue(saveResult());

  await new MutationObserver(qc, completeProfileSetupOptions(qc)).mutate({
    username: "chosen",
  });

  expect(qc.getQueryData(queryKeys.me)).toBeUndefined();
});
