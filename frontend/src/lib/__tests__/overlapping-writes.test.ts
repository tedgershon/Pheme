// Overlapping mutations on one cached value (#228). Each test holds requests
// open with deferred promises against a real QueryClient and settles them in
// a chosen order, to show what a late failure may and may not undo. A
// mutation's promise settles only after its refetch, so the tests wait for
// the refetch request (`getMe`) as the sign that a mutation has finished.

import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { resetAfterSessionChange } from "../query/invalidators";
import { queryKeys } from "../query/keys";
import {
  claimDailyOptions,
  updateProfileOptions,
} from "../query/mutations/auth";
import { placeBetOptions } from "../query/mutations/bets";
import { meQuery } from "../query/queries/auth";
import { GUEST_USER } from "../SessionProvider";
import type {
  ClaimDailyResponse,
  ProfileSaveResult,
  UserProfile,
} from "../types";

const api = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  placeBet: vi.fn(),
  claimDaily: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  ...api,
}));

afterEach(() => vi.clearAllMocks());

/** A request held open until the test settles it. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ACCOUNT: UserProfile = {
  ...GUEST_USER,
  id: "member",
  username: "member",
  display_name: "Before",
  tartan_coin_balance: 1000,
  claimed_today: false,
  claim_eligible: true,
  claim_amount: 1000,
  above_cap: false,
  current_streak: 2,
  longest_streak: 5,
};

/** A profile save's response: the stored profile, none of the computed fields. */
function saveResult(changes: Partial<ProfileSaveResult> = {}) {
  const {
    tartan_coin_balance: _balance,
    claimed_today: _claimed,
    claim_eligible: _eligible,
    claim_amount: _amount,
    above_cap: _cap,
    current_streak: _current,
    longest_streak: _longest,
    ...stored
  } = ACCOUNT;
  return { ...stored, ...changes } satisfies ProfileSaveResult;
}

const taken = () =>
  new ApiError(
    409,
    JSON.stringify({
      detail: { code: "USERNAME_TAKEN", message: "That username is taken." },
    }),
  );

const CLAIM: ClaimDailyResponse = {
  new_balance: 2000,
  claimed_amount: 1000,
  claimed_at: "2026-12-20T15:00:00Z",
};
const CLAIMED = {
  tartan_coin_balance: 2000,
  claimed_today: true,
  claim_eligible: false,
};

/**
 * A client with the account cached and observed, as the session gate does,
 * so every invalidation of the account refetches it. `seen` holds each value
 * the observer was given.
 */
function signedIn() {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.me, ACCOUNT);
  const seen: UserProfile[] = [];
  const observer = new QueryObserver(qc, { ...meQuery(), staleTime: Infinity });
  const stop = observer.subscribe((result) => {
    if (result.data) seen.push(result.data);
  });
  const me = () => qc.getQueryData<UserProfile>(queryKeys.me);
  return { qc, seen, stop, me };
}

const refetches = (count: number) =>
  vi.waitFor(() => expect(api.getMe).toHaveBeenCalledTimes(count));

const saveProfile = (
  qc: QueryClient,
  body: Parameters<typeof api.updateProfile>[0],
) => new MutationObserver(qc, updateProfileOptions(qc)).mutate(body);
const placeBet = (qc: QueryClient, amount: number) =>
  new MutationObserver(qc, placeBetOptions(qc, "m1")).mutate({
    side: "YES",
    amount,
  });
const claim = (qc: QueryClient) =>
  new MutationObserver(qc, claimDailyOptions(qc)).mutate();

describe("a profile save and a balance change on the same account", () => {
  it("a save that fails after a bet completed takes back its name and keeps the bet", async () => {
    const { qc, seen, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const bet = deferred<unknown>();
    const refetch = deferred<UserProfile>();
    api.updateProfile.mockReturnValue(save.promise);
    api.placeBet.mockReturnValue(bet.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const saving = saveProfile(qc, { display_name: "After" });
    const betting = placeBet(qc, 100);
    await vi.waitFor(() =>
      expect(me()).toMatchObject({
        display_name: "After",
        tartan_coin_balance: 900,
      }),
    );

    bet.resolve({});
    await refetches(1);
    const afterBet = seen.length;
    expect(me()).toMatchObject({
      display_name: "After",
      tartan_coin_balance: 900,
    });

    save.reject(taken());
    await refetches(2);
    expect(me()).toEqual({ ...ACCOUNT, tartan_coin_balance: 900 });

    refetch.resolve({ ...ACCOUNT, tartan_coin_balance: 900 });
    await expect(saving).rejects.toThrow("That username is taken.");
    await betting;
    expect(me()).toEqual({ ...ACCOUNT, tartan_coin_balance: 900 });
    // Once the bet completed, no value showed the balance without it.
    for (const user of seen.slice(afterBet)) {
      expect(user.tartan_coin_balance).toBe(900);
    }
    stop();
  });

  it("a save that fails while a bet is pending leaves the bet, which then completes", async () => {
    const { qc, seen, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const bet = deferred<unknown>();
    const refetch = deferred<UserProfile>();
    api.updateProfile.mockReturnValue(save.promise);
    api.placeBet.mockReturnValue(bet.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const saving = saveProfile(qc, { display_name: "After" });
    const betting = placeBet(qc, 100);
    await vi.waitFor(() => expect(me()?.tartan_coin_balance).toBe(900));
    const afterBetStarted = seen.length;

    save.reject(taken());
    await refetches(1);
    expect(me()).toEqual({ ...ACCOUNT, tartan_coin_balance: 900 });

    bet.resolve({});
    await refetches(2);
    expect(me()).toEqual({ ...ACCOUNT, tartan_coin_balance: 900 });

    refetch.resolve({ ...ACCOUNT, tartan_coin_balance: 900 });
    await expect(saving).rejects.toThrow("That username is taken.");
    await betting;
    expect(me()).toEqual({ ...ACCOUNT, tartan_coin_balance: 900 });
    for (const user of seen.slice(afterBetStarted)) {
      expect(user.tartan_coin_balance).toBe(900);
    }
    stop();
  });

  it("a bet that fails after a save completed takes back only its stake", async () => {
    const { qc, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const bet = deferred<unknown>();
    const refetch = deferred<UserProfile>();
    api.updateProfile.mockReturnValue(save.promise);
    api.placeBet.mockReturnValue(bet.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const betting = placeBet(qc, 100);
    // The save starts only once the bet's change shows.
    await vi.waitFor(() => expect(me()?.tartan_coin_balance).toBe(900));
    const saving = saveProfile(qc, { display_name: "After" });
    await vi.waitFor(() => expect(me()?.display_name).toBe("After"));

    save.resolve(saveResult({ display_name: "After" }));
    await refetches(1);
    bet.reject(new Error("offline"));
    await refetches(2);
    expect(me()).toEqual({ ...ACCOUNT, display_name: "After" });

    refetch.resolve({ ...ACCOUNT, display_name: "After" });
    await saving;
    await expect(betting).rejects.toThrow("offline");
    stop();
  });

  it("a save that fails after a daily claim completed leaves the account claimed", async () => {
    const { qc, seen, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const claimed = deferred<ClaimDailyResponse>();
    const refetch = deferred<UserProfile>();
    api.updateProfile.mockReturnValue(save.promise);
    api.claimDaily.mockReturnValue(claimed.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const saving = saveProfile(qc, { display_name: "After" });
    const claiming = claim(qc);
    await vi.waitFor(() => expect(api.claimDaily).toHaveBeenCalled());

    claimed.resolve(CLAIM);
    await refetches(1);
    const afterClaim = seen.length;
    expect(me()).toEqual({ ...ACCOUNT, display_name: "After", ...CLAIMED });

    save.reject(taken());
    await refetches(2);
    expect(me()).toEqual({ ...ACCOUNT, ...CLAIMED });

    refetch.resolve({ ...ACCOUNT, ...CLAIMED });
    await expect(saving).rejects.toThrow("That username is taken.");
    await claiming;
    // Once claimed, the account never looked eligible again (#183).
    for (const user of seen.slice(afterClaim)) {
      expect(user).toMatchObject(CLAIMED);
    }
    stop();
  });

  it("a daily claim that completes after a save failed is shown", async () => {
    const { qc, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const claimed = deferred<ClaimDailyResponse>();
    const refetch = deferred<UserProfile>();
    api.updateProfile.mockReturnValue(save.promise);
    api.claimDaily.mockReturnValue(claimed.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const saving = saveProfile(qc, { display_name: "After" });
    const claiming = claim(qc);
    await vi.waitFor(() => expect(api.claimDaily).toHaveBeenCalled());

    save.reject(taken());
    await refetches(1);
    expect(me()).toEqual(ACCOUNT);

    claimed.resolve(CLAIM);
    await refetches(2);
    expect(me()).toEqual({ ...ACCOUNT, ...CLAIMED });

    refetch.resolve({ ...ACCOUNT, ...CLAIMED });
    await expect(saving).rejects.toThrow("That username is taken.");
    await claiming;
    stop();
  });
});

describe("two saves of the same field", () => {
  const one = { oracle: "oracle-1" };
  const both = { oracle: "oracle-1", degen: "degen-2" };

  it("an earlier badge save that fails leaves a later pending one showing", async () => {
    const { qc, stop, me } = signedIn();
    const first = deferred<ProfileSaveResult>();
    const second = deferred<ProfileSaveResult>();
    const refetch = deferred<UserProfile>();
    api.updateProfile
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const equipping = saveProfile(qc, { equipped_badges: one });
    const equippingBoth = saveProfile(qc, { equipped_badges: both });
    await vi.waitFor(() => expect(me()?.equipped_badges).toEqual(both));

    first.reject(new Error("offline"));
    await refetches(1);
    expect(me()?.equipped_badges).toEqual(both);

    second.resolve(saveResult({ equipped_badges: both }));
    await refetches(2);
    expect(me()?.equipped_badges).toEqual(both);

    refetch.resolve({ ...ACCOUNT, equipped_badges: both });
    await expect(equipping).rejects.toThrow("offline");
    await equippingBoth;
    stop();
  });

  it("a later badge save that fails falls back to the earlier saved one", async () => {
    const { qc, stop, me } = signedIn();
    const first = deferred<ProfileSaveResult>();
    const second = deferred<ProfileSaveResult>();
    const refetch = deferred<UserProfile>();
    api.updateProfile
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    api.getMe.mockReturnValue(refetch.promise);

    const equipping = saveProfile(qc, { equipped_badges: one });
    const equippingBoth = saveProfile(qc, { equipped_badges: both });
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));

    first.resolve(saveResult({ equipped_badges: one }));
    await refetches(1);
    // The later save is still pending, so it still shows.
    expect(me()?.equipped_badges).toEqual(both);

    second.reject(new Error("offline"));
    await refetches(2);
    expect(me()?.equipped_badges).toEqual(one);

    refetch.resolve({ ...ACCOUNT, equipped_badges: one });
    await equipping;
    await expect(equippingBoth).rejects.toThrow("offline");
    stop();
  });
});

describe("server values end pending changes", () => {
  it("a refetch that lands first stays when the save then fails", async () => {
    const { qc, seen, stop, me } = signedIn();
    const save = deferred<ProfileSaveResult>();
    const fromServer = { ...ACCOUNT, tartan_coin_balance: 1500 };
    api.updateProfile.mockReturnValue(save.promise);
    api.getMe.mockResolvedValue(fromServer);

    const saving = saveProfile(qc, { display_name: "After" });
    await vi.waitFor(() => expect(me()?.display_name).toBe("After"));
    // A change from another device arrives, for example on window focus.
    await qc.refetchQueries({ queryKey: queryKeys.me });
    expect(me()).toEqual(fromServer);
    const afterRefetch = seen.length;

    save.reject(taken());
    await expect(saving).rejects.toThrow("That username is taken.");

    expect(me()).toEqual(fromServer);
    for (const user of seen.slice(afterRefetch)) {
      expect(user).toEqual(fromServer);
    }
    stop();
  });

  it("writes from the previous session never reach the next account", async () => {
    const { qc, seen, stop, me } = signedIn();
    const next: UserProfile = {
      ...ACCOUNT,
      id: "next",
      username: "next",
      display_name: "Next",
      tartan_coin_balance: 300,
    };
    const failing = deferred<ProfileSaveResult>();
    const succeeding = deferred<ProfileSaveResult>();
    const claimed = deferred<ClaimDailyResponse>();
    api.updateProfile
      .mockReturnValueOnce(failing.promise)
      .mockReturnValueOnce(succeeding.promise);
    api.claimDaily.mockReturnValue(claimed.promise);
    api.getMe.mockResolvedValue(next);

    const failed = saveProfile(qc, { display_name: "Rejected" });
    const saved = saveProfile(qc, { username: "renamed" });
    const claiming = claim(qc);
    await vi.waitFor(() => expect(api.claimDaily).toHaveBeenCalled());

    await resetAfterSessionChange(qc);
    await vi.waitFor(() => expect(me()).toEqual(next));
    const afterSwitch = seen.length;

    failing.reject(taken());
    succeeding.resolve(saveResult({ username: "renamed" }));
    claimed.resolve(CLAIM);
    await expect(failed).rejects.toThrow("That username is taken.");
    await saved;
    await claiming;

    expect(me()).toEqual(next);
    for (const user of seen.slice(afterSwitch)) {
      expect(user).toEqual(next);
    }
    stop();
  });
});
