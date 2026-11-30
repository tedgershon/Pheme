import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LeaderboardPage from "@/app/leaderboard/[[...filters]]/page";
import MarketDetailClient from "@/app/markets/[id]/detail-client";
import MarketSegmentPage from "@/app/markets/[id]/page";
import { MarketsView } from "@/app/markets/markets-view";
import MarketsPage from "@/app/markets/page";
import {
  getMarket,
  getPointsLeaderboard,
  listBetsForMarket,
  listMarkets,
} from "@/lib/api";
import { CATEGORIES } from "@/lib/constants";
import { topicSlug } from "@/lib/filter-paths";

// Server routing for the filter paths in #133: which page a path renders,
// which list it prefetches, and which explicit defaults redirect.

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect ${path}`);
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
    expect(listMarkets).toHaveBeenCalledWith(undefined, expect.anything());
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
        { category: topic },
        expect.anything(),
      );
      expect(getMarket).not.toHaveBeenCalled();
    },
  );

  it("/markets/all redirects to /markets", async () => {
    await expect(segmentPage("all")).rejects.toThrow("redirect /markets");
    expect(navigation.redirect).toHaveBeenCalledWith("/markets");
  });

  it("/markets/<uuid> still renders the market detail page", async () => {
    const page = (await segmentPage(MARKET_ID)) as ReactElement<{
      children: ReactElement<{ id: string }>;
    }>;
    const detail = page.props.children;
    expect(detail.type).toBe(MarketDetailClient);
    expect(detail.props.id).toBe(MARKET_ID);
    expect(getMarket).toHaveBeenCalledWith(MARKET_ID, expect.anything());
    expect(listBetsForMarket).toHaveBeenCalled();
    expect(listMarkets).not.toHaveBeenCalled();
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
