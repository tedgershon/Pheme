import {
  MutationObserver,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MarketDetail from "@/app/markets/[id]/detail-client";
import MarketPage from "@/app/markets/[id]/page";
import { placeBetOptions } from "@/features/betting/mutations";
import { FeaturedMarket } from "@/features/markets/hottest-market";
import { TrendingMarkets } from "@/features/markets/market-highlights";
import { marketQuery, trendingMarketsQuery } from "@/features/markets/queries";
import {
  getMarket,
  type ListBetsParams,
  listBetsForMarket,
  placeBet,
} from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import type { Bet, Market, PricePoint } from "@/lib/types";

const charts = vi.hoisted(() => [] as PricePoint[][]);

vi.mock("@/features/markets/probability-chart", () => ({
  ProbabilityChart: ({ data }: { data: PricePoint[] }) => {
    charts.push(data);
    return null;
  },
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getMarket: vi.fn(),
  listBetsForMarket: vi.fn(),
  placeBet: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/markets/busy-market",
}));

vi.mock("@/lib/query/queries/auth", () => ({
  useMe: () => ({
    user: { id: "viewer", role: "user", tartan_coin_balance: 500 },
  }),
}));

vi.mock("@/lib/SessionProvider", () => ({
  useSession: () => ({ isDemo: false }),
}));

const market = {
  id: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
  slug: "busy-market",
  title: "Busy market",
  categories: ["All"],
  status: "open",
  close_at: "2099-01-01",
  market_type: "binary",
  yes_pool_total: 30,
  no_pool_total: 20,
} as Market;

const START = Date.parse("2026-12-01T12:00:00Z");

// Newest first, as the API returns it. Positions 48 to 51 share a time, and
// everything past the newest 50 is NO, so reading more would move the chart.
const HISTORY: Bet[] = Array.from({ length: 600 }, (_, position) => ({
  id: `bet-${600 - position}`,
  user_id: "other",
  market_id: market.id,
  side: position < 50 && position % 3 !== 0 ? "YES" : "NO",
  amount: position + 1,
  created_at: new Date(
    START - (position >= 48 && position <= 51 ? 48 : position) * 1000,
  ).toISOString(),
}));

function chartOf(newestFirst: Bet[]): PricePoint[] {
  let yes = 0;
  let total = 0;
  return [...newestFirst].reverse().map((bet) => {
    total += bet.amount;
    if (bet.side === "YES") yes += bet.amount;
    return {
      timestamp: bet.created_at,
      probability: Math.round((yes / total) * 100),
    };
  });
}

let feed = HISTORY;

beforeEach(() => {
  feed = HISTORY;
  charts.length = 0;
  vi.clearAllMocks();
  vi.mocked(getMarket).mockResolvedValue(market);
  vi.mocked(listBetsForMarket).mockImplementation(
    async (_id, { limit = 50, offset = 0 }: ListBetsParams = {}) =>
      feed.slice(offset, offset + limit),
  );
});

function settledClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });
}

function render(client: QueryClient, element: ReactElement) {
  charts.length = 0;
  const markup = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, element),
  );
  return { markup, chart: charts.at(-1) };
}

function betQueries(client: QueryClient) {
  return client
    .getQueryCache()
    .findAll({ queryKey: queryKeys.bets.forMarket(market.id) });
}

function activityAmounts(markup: string) {
  const activity = markup.slice(markup.indexOf("Recent activity"));
  return [...activity.matchAll(/<img[^>]*>([\d,]+)<\/span>/g)].map((match) =>
    Number(match[1].replace(",", "")),
  );
}

const CALLERS = {
  Home: createElement(FeaturedMarket, { market }),
  Markets: createElement(TrendingMarkets),
  "market detail": createElement(MarketDetail, { id: market.id }),
};

describe("the recent-bets chart window", () => {
  it("is one request and one cache entry across Home, Markets and market detail", async () => {
    const client = settledClient();
    client.setQueryData(marketQuery(market.id).queryKey, market);
    client.setQueryData(trendingMarketsQuery(4).queryKey, [market]);

    render(client, CALLERS.Home);
    await Promise.all(betQueries(client).map((query) => query.fetch()));

    for (const [screen, element] of Object.entries(CALLERS)) {
      expect(render(client, element).chart, screen).toEqual(
        chartOf(HISTORY.slice(0, 50)),
      );
    }
    expect(betQueries(client)).toHaveLength(1);
    expect(vi.mocked(listBetsForMarket).mock.calls).toEqual([
      [market.id, { limit: 50 }, expect.anything()],
    ]);
  });

  it.each(Object.entries(CALLERS))(
    "is what %s fetches on a cold load",
    async (_screen, element) => {
      const client = settledClient();
      client.setQueryData(marketQuery(market.id).queryKey, market);
      client.setQueryData(trendingMarketsQuery(4).queryKey, [market]);

      render(client, element);
      await Promise.all(betQueries(client).map((query) => query.fetch()));

      expect(render(client, element).chart).toHaveLength(50);
      expect(vi.mocked(listBetsForMarket).mock.calls).toEqual([
        [market.id, { limit: 50 }, expect.anything()],
      ]);
    },
  );

  it("orders tied bets in the chart as the reverse of the API", async () => {
    const client = settledClient();
    client.setQueryData(marketQuery(market.id).queryKey, market);
    render(client, CALLERS["market detail"]);
    await Promise.all(betQueries(client).map((query) => query.fetch()));

    const { markup, chart } = render(client, CALLERS["market detail"]);
    // Position 49 (YES 50) comes before position 48 (NO 49).
    expect(chart?.slice(0, 2).map((point) => point.probability)).toEqual([
      100, 51,
    ]);
    expect(activityAmounts(markup)).toEqual(
      HISTORY.slice(0, 50).map((bet) => bet.amount),
    );
  });

  it.each([
    ["Home", CALLERS.Home, 3],
    ["Markets", CALLERS.Markets, 1],
    ["market detail", CALLERS["market detail"], 2],
  ] as const)("is charted by %s from %i bets", (_screen, element, minimum) => {
    for (const count of [0, minimum - 1, minimum]) {
      const client = settledClient();
      client.setQueryData(marketQuery(market.id).queryKey, market);
      client.setQueryData(trendingMarketsQuery(4).queryKey, [market]);
      // Registers the screen's own query, so the history lands on its key.
      render(client, element);
      for (const query of betQueries(client)) {
        client.setQueryData(query.queryKey, HISTORY.slice(0, count));
      }
      expect(render(client, element).chart?.length, `${count} bets`).toBe(
        count < minimum ? undefined : count,
      );
    }
  });

  it("survives server prefetch and hydration, then refreshes after a bet", async () => {
    const client = settledClient();
    const page = await MarketPage({
      params: Promise.resolve({ id: market.slug }),
    });

    expect(render(client, page).chart).toEqual(chartOf(HISTORY.slice(0, 50)));
    expect(vi.mocked(listBetsForMarket).mock.calls).toEqual([
      [market.id, { limit: 50 }, expect.anything()],
    ]);

    const [query] = betQueries(client);
    const unsubscribe = new QueryObserver(client, {
      ...query.options,
      queryKey: query.queryKey,
    }).subscribe(() => {});
    const placed: Bet = {
      ...HISTORY[0],
      id: "bet-new",
      user_id: "viewer",
      side: "YES",
      amount: 1000,
      created_at: new Date(START + 1000).toISOString(),
    };
    vi.mocked(placeBet).mockImplementation(async () => {
      feed = [placed, ...HISTORY];
      return { bet_id: placed.id, new_balance: 0 };
    });

    await new MutationObserver(
      client,
      placeBetOptions(client, market.id),
    ).mutate({ side: "YES", amount: 1000 });
    unsubscribe();

    const after = render(
      client,
      createElement(MarketDetail, { id: market.id }),
    );
    const window = [placed, ...HISTORY.slice(0, 49)];
    expect(after.chart).toEqual(chartOf(window));
    expect(activityAmounts(after.markup)).toEqual(
      window.map((bet) => bet.amount),
    );
    expect(vi.mocked(listBetsForMarket).mock.calls.at(-1)?.[1]).toEqual({
      limit: 50,
    });
  });
});
