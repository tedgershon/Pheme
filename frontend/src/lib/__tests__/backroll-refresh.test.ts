// What a backroll refreshes in the submitting admin's client (#228). The SQL
// deletes the bets after the cutoff, refunds them as payouts to their bettors
// (the admin may be one) and can close the market. Pages that are open
// refetch at once, others are marked stale, and a failed backroll refreshes
// the same pages, since another admin may have backrolled the market first.

import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { invalidateAfterBackroll } from "../query/invalidators";
import { queryKeys } from "../query/keys";
import { backrollMarketOptions } from "../query/mutations/admin";
import { meQuery } from "../query/queries/auth";
import { pointsLeaderboardQuery } from "../query/queries/leaderboard";
import { betsForMarketQuery } from "../query/queries/markets";
import {
  portfolioQuery,
  transactionsPageQuery,
} from "../query/queries/portfolio";
import { rewardsQuery } from "../query/queries/rewards";
import { GUEST_USER } from "../SessionProvider";
import type { UserProfile } from "../types";

const api = vi.hoisted(() => ({
  getMe: vi.fn(),
  backrollMarket: vi.fn(),
  listBetsForMarket: vi.fn(),
  getPortfolio: vi.fn(),
  getTransactionsPage: vi.fn(),
  getUserRewards: vi.fn(),
  getPointsLeaderboard: vi.fn(),
}));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  ...api,
}));

afterEach(() => vi.clearAllMocks());

const ADMIN: UserProfile = {
  ...GUEST_USER,
  id: "admin",
  username: "admin",
  role: "admin",
  tartan_coin_balance: 990,
};
const MARKET_BETS = [{ id: "b1", user_id: "admin", amount: 10 }];

const REFUSED = () =>
  Promise.reject(
    new ApiError(
      409,
      JSON.stringify({
        detail: {
          code: "MARKET_ALREADY_BACKROLLED",
          message: "This market has already been backrolled.",
        },
      }),
    ),
  );
const BACKROLL = {
  marketId: "m1",
  body: { cutoff_date: "2026-12-01T00:00:00Z", close_market: true },
};

/** A request held open until the test answers it. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** The admin on the market page, with Portfolio and a ranking cached. */
function marketPage() {
  const qc = new QueryClient();
  qc.setQueryData(meQuery().queryKey, ADMIN);
  qc.setQueryData(betsForMarketQuery("m1").queryKey, MARKET_BETS as never);
  qc.setQueryData(portfolioQuery().queryKey, MARKET_BETS as never);
  qc.setQueryData(pointsLeaderboardQuery("weekly", null).queryKey, []);
  // Mounted, as on the page, so an invalidation refetches each at once.
  const stops = [
    meQuery(),
    betsForMarketQuery("m1"),
    portfolioQuery(),
    pointsLeaderboardQuery("weekly", null),
  ].map((query) =>
    new QueryObserver(qc, {
      ...(query as ReturnType<typeof meQuery>),
      staleTime: Infinity,
    }).subscribe(() => {}),
  );
  api.getMe.mockResolvedValue({ ...ADMIN, tartan_coin_balance: 1000 });
  api.listBetsForMarket.mockResolvedValue([]);
  api.getPortfolio.mockResolvedValue([]);
  api.getPointsLeaderboard.mockResolvedValue([]);
  return {
    qc,
    stop: () => {
      for (const stop of stops) stop();
    },
  };
}

describe("a backroll's refresh", () => {
  it.each([
    ["succeeds", () => Promise.resolve({ bets_cancelled: 1 })],
    ["is refused because another admin backrolled first", REFUSED],
  ])(
    "refetches the open wallet, bets and positions when it %s, and leaves the ranking cached",
    async (_outcome, answer) => {
      const { qc, stop } = marketPage();
      api.backrollMarket.mockImplementation(answer);

      await new MutationObserver(qc, backrollMarketOptions(qc))
        .mutate(BACKROLL)
        .catch(() => {});

      expect(api.getMe).toHaveBeenCalledTimes(1);
      expect(api.listBetsForMarket).toHaveBeenCalledTimes(1);
      expect(api.getPortfolio).toHaveBeenCalledTimes(1);
      expect(qc.getQueryData(queryKeys.me)).toMatchObject({
        tartan_coin_balance: 1000,
      });
      expect(qc.getQueryData(betsForMarketQuery("m1").queryKey)).toEqual([]);
      expect(qc.getQueryData(portfolioQuery().queryKey)).toEqual([]);
      expect(api.getPointsLeaderboard).not.toHaveBeenCalled();
      const ranking = pointsLeaderboardQuery("weekly", null).queryKey;
      expect(qc.getQueryState(ranking)?.isInvalidated).toBe(false);
      expect(qc.getQueryData(ranking)).toEqual([]);
      stop();
    },
  );

  // The admin opens a page while the backroll runs. Its first request reads
  // the page before the refund but is answered only after the backroll: the
  // refresh must not take that answer as the page after the backroll.
  it.each([
    ["succeeds", () => Promise.resolve({ bets_cancelled: 1 })],
    ["is refused because another admin backrolled first", REFUSED],
  ])(
    "requests again each page whose first request was on its way when it %s",
    async (_outcome, answer) => {
      const qc = new QueryClient();
      qc.setQueryData(meQuery().queryKey, ADMIN);
      api.getMe.mockResolvedValue(ADMIN);
      const pages = [
        {
          load: api.getPortfolio,
          open: () => new QueryObserver(qc, portfolioQuery()),
        },
        {
          load: api.getTransactionsPage,
          open: () =>
            new QueryObserver(
              qc,
              transactionsPageQuery({}, { size: 10, page: 0 }),
            ),
        },
        {
          load: api.listBetsForMarket,
          open: () => new QueryObserver(qc, betsForMarketQuery("m1")),
        },
        {
          load: api.getUserRewards,
          open: () => new QueryObserver(qc, rewardsQuery()),
        },
      ].map(({ load, open }) => {
        const beforeRefund = deferred<unknown>();
        const afterRefund = deferred<unknown>();
        load
          .mockReturnValueOnce(beforeRefund.promise)
          .mockReturnValueOnce(afterRefund.promise);
        const observer = open();
        return {
          load,
          beforeRefund,
          afterRefund,
          query: { queryKey: observer.options.queryKey },
          stop: observer.subscribe(() => {}),
        };
      });
      for (const { load } of pages) {
        await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      }

      api.backrollMarket.mockImplementation(answer);
      const settled = new MutationObserver(qc, backrollMarketOptions(qc))
        .mutate(BACKROLL)
        .catch(() => {});
      // The refresh has begun.
      for (const { query } of pages) {
        await vi.waitFor(() =>
          expect(qc.getQueryState(query.queryKey)?.isInvalidated).toBe(true),
        );
      }
      for (const { beforeRefund, afterRefund } of pages) {
        beforeRefund.resolve(["before the refund"]);
        afterRefund.resolve(["after the refund"]);
      }
      await settled;

      for (const { query, load, stop } of pages) {
        await vi.waitFor(() =>
          expect(
            qc.getQueryData(query.queryKey),
            String(query.queryKey),
          ).toEqual(["after the refund"]),
        );
        expect(load).toHaveBeenCalledTimes(2);
        stop();
      }
    },
  );

  it("marks the admin's ledger, badge progress and queues stale and leaves other markets' bets alone", async () => {
    const qc = new QueryClient();
    const affected = [
      queryKeys.portfolio.transactionsPage({}, { size: 10, page: 0 }),
      queryKeys.markets.detail("m1"),
      queryKeys.markets.list(),
      queryKeys.rewards,
      queryKeys.admin.dashboard,
      queryKeys.admin.reviewQueue,
      queryKeys.admin.disputeCases,
    ];
    const unrelated = [
      queryKeys.bets.forMarket("m2"),
      queryKeys.disputes.detail("m2"),
      queryKeys.notifications.unreadCount,
      queryKeys.pointsLeaderboard("weekly", null),
    ];
    for (const key of [...affected, ...unrelated]) {
      qc.setQueryData(key, "cached");
    }

    await invalidateAfterBackroll(qc, "m1");

    for (const key of affected) {
      expect(qc.getQueryState(key)?.isInvalidated, String(key)).toBe(true);
    }
    for (const key of unrelated) {
      expect(qc.getQueryState(key)?.isInvalidated, String(key)).toBe(false);
      expect(qc.getQueryData(key)).toBe("cached");
    }
  });
});
