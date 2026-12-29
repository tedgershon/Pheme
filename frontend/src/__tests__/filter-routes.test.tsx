import type { DehydratedState } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LeaderboardPage from "@/app/leaderboard/[[...filters]]/page";
import MarketDetailClient from "@/app/markets/[id]/detail-client";
import MarketSegmentPage from "@/app/markets/[id]/page";
import MarketSlugClient from "@/app/markets/[id]/slug-client";
import { MarketsView } from "@/app/markets/markets-view";
import MarketsPage from "@/app/markets/page";
import { CATEGORIES } from "@/features/market-topics/taxonomy";
import { popularThenNewest } from "@/features/markets/market-sort";
import {
  ApiError,
  getMarket,
  getPointsLeaderboard,
  listBetsForMarket,
  listMarkets,
} from "@/lib/api";
import { topicSlug } from "@/lib/filter-paths";
import { queryKeys } from "@/lib/query/keys";
import type { Market } from "@/lib/types";

// Server routing for the filter paths and the market paths:
// which page a path renders, what it prefetches, and which paths redirect.

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect ${path}`);
  }),
  permanentRedirect: vi.fn((path: string) => {
    throw new Error(`permanent redirect ${path}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
  usePathname: vi.fn(() => "/"),
}));
vi.mock("next/navigation", () => navigation);

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getMarket: vi.fn(async () => ({})),
  getPointsLeaderboard: vi.fn(async () => []),
  listBetsForMarket: vi.fn(async () => []),
  listMarkets: vi.fn(async () => []),
}));

const MARKET_ID = "3f1c2a4e-9b7d-4e2a-8c61-5d0f7a9b1e23";
const MARKET = {
  id: MARKET_ID,
  slug: "will-cmu-win-homecoming",
  title: "Will CMU win Homecoming?",
} as Market;
const MISSING = new ApiError(404, "");
const TOPICS: [string, string | null][] = [
  ["All", null],
  ...CATEGORIES.map((topic): [string, string] => [topic, topic]),
];
const PERIODS = [
  ["weekly", null],
  ["monthly", "month"],
  ["all_time", "all"],
] as const;

function segmentPage(id: string) {
  return MarketSegmentPage({ params: Promise.resolve({ id }) });
}

function leaderboardPage(...segments: string[]) {
  return LeaderboardPage({
    params: Promise.resolve(segments.length ? { filters: segments } : {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Markets routes", () => {
  it("/markets prefetches every market", async () => {
    const view = MarketsPage() as ReactElement<{ topic: string | null }>;
    expect(view.type).toBe(MarketsView);
    expect(view.props.topic).toBeNull();
    await MarketsView(view.props);
    expect(listMarkets).toHaveBeenCalledExactlyOnceWith(
      { limit: 100, offset: 0 },
      expect.anything(),
    );
  });

  it("reads every page of the listing, keeping one copy of each market", async () => {
    const page = (from: number, count: number) =>
      Array.from(
        { length: count },
        (_, i) =>
          ({
            id: `m${from + i}`,
            created_at: new Date(
              Date.UTC(2026, 0, 1) - (from + i) * 1000,
            ).toISOString(),
            yes_pool_total: 0,
            no_pool_total: from + i === 100 ? 500 : 0,
          }) as Market,
      );
    vi.mocked(listMarkets)
      .mockResolvedValueOnce(page(0, 100))
      // A market created between requests moves m99 onto this page too.
      .mockResolvedValueOnce(page(99, 100))
      .mockResolvedValueOnce(page(199, 3));
    const view = (await MarketsView({ topic: null })) as ReactElement<{
      state: DehydratedState;
    }>;
    expect(vi.mocked(listMarkets).mock.calls.map(([p]) => p?.offset)).toEqual([
      0, 100, 200,
    ]);
    const markets = view.props.state.queries[0].state.data as Market[];
    expect(markets.map((m) => m.id)).toEqual(page(0, 202).map((m) => m.id));
    expect(popularThenNewest(markets)[0].id).toBe("m100");
  });

  it.each(CATEGORIES.map((topic) => [topicSlug(topic), topic]))(
    "/markets/%s renders the filtered list",
    async (slug, topic) => {
      const view = (await segmentPage(slug)) as ReactElement<{
        topic: string;
      }>;
      expect(view.type).toBe(MarketsView);
      expect(view.props.topic).toBe(topic);
      await MarketsView(view.props);
      expect(listMarkets).toHaveBeenCalledWith(
        { category: topic, limit: 100, offset: 0 },
        expect.anything(),
      );
      expect(getMarket).not.toHaveBeenCalled();
    },
  );

  it("/markets/all redirects to /markets", async () => {
    await expect(segmentPage("all")).rejects.toThrow("redirect /markets");
    expect(navigation.redirect).toHaveBeenCalledWith("/markets");
  });
});

describe("Market paths", () => {
  /** The hydrated cache a slug page sends, by query key. */
  function hydrated(page: ReactElement<{ state: DehydratedState }>) {
    return new Map(
      page.props.state.queries.map((q) => [
        JSON.stringify(q.queryKey),
        q.state.data,
      ]),
    );
  }

  it("/markets/<slug> renders the market and prefetches it by ID", async () => {
    vi.mocked(getMarket).mockResolvedValueOnce(MARKET);
    const page = (await segmentPage(MARKET.slug)) as ReactElement<{
      state: DehydratedState;
      children: ReactElement<{ slug: string }>;
    }>;
    const client = page.props.children;
    expect(client.type).toBe(MarketSlugClient);
    expect(client.props.slug).toBe(MARKET.slug);
    expect(getMarket).toHaveBeenCalledTimes(1);
    expect(getMarket).toHaveBeenCalledWith(MARKET.slug, expect.anything());
    expect(listBetsForMarket).toHaveBeenCalledWith(
      MARKET_ID,
      { limit: 50 },
      expect.anything(),
    );
    const cache = hydrated(page);
    expect(
      cache.get(JSON.stringify(queryKeys.marketIdForSlug(MARKET.slug))),
    ).toBe(MARKET_ID);
    expect(cache.get(JSON.stringify(queryKeys.markets.detail(MARKET_ID)))).toBe(
      MARKET,
    );
    expect(navigation.permanentRedirect).not.toHaveBeenCalled();
    expect(listMarkets).not.toHaveBeenCalled();
  });

  it("/markets/<slug> the server cannot see is left to the client", async () => {
    // Private markets and unknown slugs: the client looks again with the session.
    vi.mocked(getMarket).mockRejectedValueOnce(MISSING);
    const page = (await segmentPage("pending-proposal")) as ReactElement<{
      children: ReactElement<{ slug: string }>;
    }>;
    expect(page.props.children.type).toBe(MarketSlugClient);
    expect(page.props.children.props.slug).toBe("pending-proposal");
    expect(listBetsForMarket).not.toHaveBeenCalled();
  });

  it.each(CATEGORIES.map((topic) => [`${topicSlug(topic)}-2`]))(
    "/markets/%s is a market page, not a topic filter",
    async (slug) => {
      vi.mocked(getMarket).mockResolvedValueOnce({ ...MARKET, slug });
      const page = (await segmentPage(slug)) as ReactElement<{
        children: ReactElement<{ slug: string }>;
      }>;
      expect(page.props.children.type).toBe(MarketSlugClient);
      expect(getMarket).toHaveBeenCalledWith(slug, expect.anything());
      expect(listMarkets).not.toHaveBeenCalled();
    },
  );

  it.each([MARKET_ID, MARKET_ID.toUpperCase()])(
    "/markets/%s redirects to the market's slug path",
    async (id) => {
      vi.mocked(getMarket).mockResolvedValueOnce(MARKET);
      await expect(segmentPage(id)).rejects.toThrow(
        `permanent redirect /markets/${MARKET.slug}`,
      );
      expect(getMarket).toHaveBeenCalledWith(id, expect.anything());
      expect(listBetsForMarket).not.toHaveBeenCalled();
    },
  );

  it("/markets/<uuid> the server cannot see renders the detail page by ID", async () => {
    // The client loads it with the session, then shows the slug path.
    vi.mocked(getMarket).mockRejectedValueOnce(MISSING);
    const page = (await segmentPage(MARKET_ID)) as ReactElement<{
      id: string;
    }>;
    expect(page.type).toBe(MarketDetailClient);
    expect(page.props.id).toBe(MARKET_ID);
    expect(navigation.permanentRedirect).not.toHaveBeenCalled();
  });
});

describe("Leaderboard routes", () => {
  describe.each(PERIODS)("%s", (period, segment) => {
    it.each(TOPICS)("prefetches the %s board", async (_, topic) => {
      const segments = [segment, topic && topicSlug(topic)].filter(
        (s): s is string => Boolean(s),
      );
      await leaderboardPage(...segments);
      expect(navigation.redirect).not.toHaveBeenCalled();
      expect(getPointsLeaderboard).toHaveBeenCalledWith(
        period,
        topic,
        expect.anything(),
      );
    });
  });

  it.each(TOPICS)(
    "an explicit week with %s redirects to its canonical path",
    async (_, topic) => {
      const slug = topic ? topicSlug(topic) : null;
      await expect(
        leaderboardPage("week", ...(slug ? [slug] : [])),
      ).rejects.toThrow("redirect");
      expect(navigation.redirect).toHaveBeenCalledWith(
        slug ? `/leaderboard/${slug}` : "/leaderboard",
      );
      expect(getPointsLeaderboard).not.toHaveBeenCalled();
    },
  );

  it.each(["unknown", "sports/month", "month/all", "all/sports/extra"])(
    "/leaderboard/%s is not found",
    async (rest) => {
      await expect(leaderboardPage(...rest.split("/"))).rejects.toThrow(
        "not found",
      );
      expect(getPointsLeaderboard).not.toHaveBeenCalled();
    },
  );
});
