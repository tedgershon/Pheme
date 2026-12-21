// Overlapping mutations on one cached value (#228). Each test holds requests
// open with deferred promises against a real QueryClient and settles them in
// a chosen order, to show what a late failure may and may not undo. A
// mutation's promise settles only after its refetch, so the tests wait for
// the refetch request (`getMe`) as the sign that a mutation has finished.
// Bets and claims share one lane, and profile saves another: a request is
// sent only once the one before it in its lane is answered, and the account
// is refetched after the last of them.

import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { resetAfterSessionChange } from "../query/invalidators";
import { queryKeys } from "../query/keys";
import { backrollMarketOptions } from "../query/mutations/admin";
import {
  badgeMapForEdit,
  claimDailyOptions,
  updateProfileOptions,
} from "../query/mutations/auth";
import { placeBetOptions } from "../query/mutations/bets";
import { meQuery } from "../query/queries/auth";
import { GUEST_USER } from "../SessionProvider";
import type {
  ClaimDailyResponse,
  PlaceBetResponse,
  ProfileSaveResult,
  UserProfile,
} from "../types";

const api = vi.hoisted(() => ({
  updateProfile: vi.fn(),
  placeBet: vi.fn(),
  claimDaily: vi.fn(),
  backrollMarket: vi.fn(),
  getMe: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  ...api,
}));

// Also drops answers a failed test left queued for the next one.
afterEach(() => vi.resetAllMocks());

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
/** A 100-coin bet's response: the balance after it. */
const BET: PlaceBetResponse = { bet_id: "b1", new_balance: 900 };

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

/** Lets every callback of a response that has already arrived run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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
    const bet = deferred<PlaceBetResponse>();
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

    bet.resolve(BET);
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
    const bet = deferred<PlaceBetResponse>();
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

    bet.resolve(BET);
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
    const bet = deferred<PlaceBetResponse>();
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
  // The later save is sent only once the earlier one is answered, and the
  // account is refetched only after the last of them, so the refetch cannot
  // land before the server runs the later save and end its change.
  const one = { oracle: "oracle-1" };
  const both = { oracle: "oracle-1", degen: "degen-2" };

  it("an earlier badge save that fails leaves the later one showing, which is then sent", async () => {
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
    await settle();
    expect(api.updateProfile).toHaveBeenCalledTimes(1);

    first.reject(new Error("offline"));
    await expect(equipping).rejects.toThrow("offline");
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));
    expect(me()?.equipped_badges).toEqual(both);
    expect(api.getMe).not.toHaveBeenCalled();

    second.resolve(saveResult({ equipped_badges: both }));
    await refetches(1);
    expect(me()?.equipped_badges).toEqual(both);

    refetch.resolve({ ...ACCOUNT, equipped_badges: both });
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
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));

    first.resolve(saveResult({ equipped_badges: one }));
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));
    await equipping;
    // The later save is still pending, so it still shows.
    expect(me()?.equipped_badges).toEqual(both);
    expect(api.getMe).not.toHaveBeenCalled();

    second.reject(new Error("offline"));
    await refetches(1);
    expect(me()?.equipped_badges).toEqual(one);

    refetch.resolve({ ...ACCOUNT, equipped_badges: one });
    await expect(equippingBoth).rejects.toThrow("offline");
    stop();
  });
});

describe("a bet and a daily claim on the same wallet", () => {
  // The server runs the two requests in the order they were made, so each
  // response states the balance after the requests before it. Each case makes
  // one request, then the other, and answers them in the order given. Every
  // refetch of the account fails, so only the responses can set the balance.
  it.each([
    ["bet", "claim", "claim"],
    ["bet", "claim", "bet"],
    ["claim", "bet", "claim"],
    ["claim", "bet", "bet"],
  ] as const)(
    "a %s, then a %s, answered %s first: the stake and the claim each count once",
    async (first, second, answeredFirst) => {
      const { qc, seen, stop, me } = signedIn();
      const bet = deferred<PlaceBetResponse>();
      const claimed = deferred<ClaimDailyResponse>();
      api.placeBet.mockReturnValue(bet.promise);
      api.claimDaily.mockReturnValue(claimed.promise);
      api.getMe.mockRejectedValue(new Error("offline"));
      const betFirst = first === "bet";
      const start = { bet: () => placeBet(qc, 100), claim: () => claim(qc) };
      const answer = {
        bet: () =>
          bet.resolve({ bet_id: "b1", new_balance: betFirst ? 900 : 1900 }),
        claim: () =>
          claimed.resolve({ ...CLAIM, new_balance: betFirst ? 1900 : 2000 }),
      };

      const firstDone = start[first]();
      await vi.waitFor(() =>
        expect(betFirst ? api.placeBet : api.claimDaily).toHaveBeenCalled(),
      );
      const secondDone = start[second]();
      await settle();
      answer[answeredFirst]();
      await settle();
      answer[answeredFirst === "bet" ? "claim" : "bet"]();
      await Promise.all([firstDone, secondDone]);

      expect(me()).toEqual({
        ...ACCOUNT,
        ...CLAIMED,
        tartan_coin_balance: 1900,
      });
      // No value counted the stake twice, or showed the claim without it once
      // the stake had shown.
      const balances = seen.map((user) => user.tartan_coin_balance);
      expect(balances).not.toContain(1800);
      expect(balances.slice(balances.indexOf(900))).not.toContain(2000);
      stop();
    },
  );
});

describe("badge saves from two pages", () => {
  // Rewards saves one badge; the profile page, opened while that save is on
  // its way, saves the whole map with a second badge. Each replaces the map.
  const one = { oracle: "oracle-1" };
  const both = { oracle: "oracle-1", degen: "degen-2" };

  it("a later save answered first is never hidden by the earlier one, and the next save keeps it", async () => {
    const { qc, stop, me } = signedIn();
    const first = deferred<ProfileSaveResult>();
    const second = deferred<ProfileSaveResult>();
    const third = deferred<ProfileSaveResult>();
    api.updateProfile
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    api.getMe.mockRejectedValue(new Error("offline"));

    const equipping = saveProfile(qc, { equipped_badges: one });
    const equippingBoth = saveProfile(qc, { equipped_badges: both });
    await vi.waitFor(() => expect(me()?.equipped_badges).toEqual(both));

    // The server saved them in the order they were made, so it holds both
    // badges; the later save is answered first.
    second.resolve(saveResult({ equipped_badges: both }));
    await settle();
    expect(me()?.equipped_badges).toEqual(both);
    first.resolve(saveResult({ equipped_badges: one }));
    await Promise.all([equipping, equippingBoth]);
    expect(me()?.equipped_badges).toEqual(both);

    // A third change made from what the page shows keeps the second badge.
    const architect = { ...me()?.equipped_badges, architect: "architect-3" };
    const equippingThird = saveProfile(qc, { equipped_badges: architect });
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(3));
    expect(api.updateProfile).toHaveBeenLastCalledWith({
      equipped_badges: { ...both, architect: "architect-3" },
    });
    third.resolve(saveResult({ equipped_badges: architect }));
    await equippingThird;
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

  it("writes from the previous session never reach the next account, and those still waiting are never sent", async () => {
    const { qc, seen, stop, me } = signedIn();
    const next: UserProfile = {
      ...ACCOUNT,
      id: "next",
      username: "next",
      display_name: "Next",
      tartan_coin_balance: 300,
    };
    const failing = deferred<ProfileSaveResult>();
    const claimed = deferred<ClaimDailyResponse>();
    api.updateProfile.mockReturnValue(failing.promise);
    api.claimDaily.mockReturnValue(claimed.promise);
    api.getMe.mockResolvedValue(next);

    // Sent before the switch: a save that fails and a claim that succeeds.
    const failed = saveProfile(qc, { display_name: "Rejected" });
    const claiming = claim(qc);
    // Still waiting in their lanes at the switch.
    const renaming = saveProfile(qc, { username: "renamed" });
    const betting = placeBet(qc, 100);
    await vi.waitFor(() => expect(api.claimDaily).toHaveBeenCalled());
    await vi.waitFor(() => expect(me()?.username).toBe("renamed"));

    await resetAfterSessionChange(qc);
    await vi.waitFor(() => expect(me()).toEqual(next));
    const afterSwitch = seen.length;

    failing.reject(taken());
    claimed.resolve(CLAIM);
    await expect(failed).rejects.toThrow("That username is taken.");
    await claiming;
    // Never sent with the next account's session.
    const notSent = "The account changed before this change was sent.";
    await expect(renaming).rejects.toThrow(notSent);
    await expect(betting).rejects.toThrow(notSent);
    expect(api.updateProfile).toHaveBeenCalledTimes(1);
    expect(api.placeBet).not.toHaveBeenCalled();

    expect(me()).toEqual(next);
    for (const user of seen.slice(afterSwitch)) {
      expect(user).toEqual(next);
    }
    stop();
  });
});

it("waits for a committed bet response before sending the backroll that refunds it", async () => {
  const { qc, me, stop } = signedIn();
  let balance = 1000;
  const delayedBet = deferred<PlaceBetResponse>();
  const delayedBackroll = deferred<{ bets_cancelled: number }>();
  api.placeBet.mockImplementation(() => {
    balance -= 100;
    return delayedBet.promise;
  });
  api.backrollMarket.mockImplementation(async () => {
    balance += 100;
    return delayedBackroll.promise;
  });
  api.getMe.mockImplementation(async () => ({
    ...ACCOUNT,
    tartan_coin_balance: balance,
  }));

  const betting = placeBet(qc, 100);
  await vi.waitFor(() => expect(api.placeBet).toHaveBeenCalledOnce());
  const backrolling = new MutationObserver(
    qc,
    backrollMarketOptions(qc),
  ).mutate({
    marketId: "m1",
    body: { cutoff_date: "2026-12-01T00:00:00Z", close_market: true },
  });
  await settle();
  expect(api.backrollMarket).not.toHaveBeenCalled();
  expect(me()?.tartan_coin_balance).toBe(900);

  delayedBet.resolve(BET);
  await betting;
  await vi.waitFor(() => expect(api.backrollMarket).toHaveBeenCalledOnce());
  expect(api.getMe).not.toHaveBeenCalled();

  delayedBackroll.resolve({ bets_cancelled: 1 });
  await backrolling;
  expect(api.getMe).toHaveBeenCalledOnce();
  expect(me()?.tartan_coin_balance).toBe(1000);

  api.getMe.mockRejectedValueOnce(new Error("offline"));
  await qc.invalidateQueries({ queryKey: queryKeys.me });
  expect(me()?.tartan_coin_balance).toBe(1000);
  stop();
});

it("blocks a second page's badge edit while a claim refresh shows an older equipment map", async () => {
  const { qc, me, stop } = signedIn();
  const badge = deferred<ProfileSaveResult>();
  const preSaveRead = deferred<UserProfile>();
  const first = { oracle: "oracle-1" };
  let persisted = {};
  api.updateProfile.mockImplementationOnce(() => badge.promise);
  api.claimDaily.mockResolvedValue(CLAIM);
  api.getMe
    .mockReturnValueOnce(preSaveRead.promise)
    .mockRejectedValue(new Error("offline"));

  const saving = saveProfile(qc, { equipped_badges: first });
  await vi.waitFor(() => expect(me()?.equipped_badges).toEqual(first));
  const claiming = claim(qc);
  await refetches(1);
  persisted = first;
  preSaveRead.resolve({ ...ACCOUNT, ...CLAIMED });
  await claiming;
  expect(me()?.equipped_badges).toEqual({});
  // Both Profile and Rewards use this guard before building a replacement map.
  expect(badgeMapForEdit(qc)).toBeNull();
  expect(api.updateProfile).toHaveBeenCalledOnce();

  badge.resolve(saveResult({ equipped_badges: first }));
  await saving;
  const next = badgeMapForEdit(qc);
  expect(next).toEqual(first);
  api.updateProfile.mockImplementationOnce(async (body) => {
    persisted = body.equipped_badges;
    return saveResult(body);
  });
  await saveProfile(qc, { equipped_badges: { ...next, degen: "degen-2" } });
  expect(persisted).toEqual({ ...first, degen: "degen-2" });
  stop();
});
