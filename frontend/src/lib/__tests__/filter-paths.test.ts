import { describe, expect, it } from "vitest";
import { CATEGORIES } from "@/features/market-topics/taxonomy";
import {
  MARKET_SORTS,
  marketSortFromParam,
} from "@/features/markets/market-sort";
import {
  BOARD_PERIODS,
  type BoardPeriod,
  DEFAULT_POSITION_FILTERS,
  leaderboardFilters,
  leaderboardPath,
  marketsPath,
  marketsTopic,
  POSITION_STATUSES,
  parseLeaderboardSegments,
  positionFilters,
  positionsPath,
  topicFromSlug,
  topicSlug,
  unfilteredPath,
} from "../filter-paths";

// The expected slugs. A new category needs a row here.
const SLUGS: Record<string, string> = {
  Buggy: "buggy",
  Academics: "academics",
  "Greek Life": "greek-life",
  Sports: "sports",
  Carnival: "carnival",
  Clubs: "clubs",
  Events: "events",
  Dining: "dining",
};

/** Every topic selection, with null for the default All. */
const TOPICS: [string, string | null][] = [
  ["All", null],
  ...CATEGORIES.map((topic): [string, string] => [topic, topic]),
];

const PERIODS: [BoardPeriod, string | null][] = [
  ["weekly", null],
  ["monthly", "month"],
  ["all_time", "all"],
];

const MARKET_ID = "3f1c2a4e-9b7d-4e2a-8c61-5d0f7a9b1e23";

function path(...segments: (string | null)[]) {
  return segments.filter(Boolean).join("/");
}

describe("topic slugs", () => {
  it("cover exactly the shared category list", () => {
    expect(CATEGORIES).toEqual(Object.keys(SLUGS));
  });

  it.each(CATEGORIES)("%s has a lowercase, hyphenated slug", (topic) => {
    expect(topicSlug(topic)).toBe(SLUGS[topic]);
    expect(topicFromSlug(SLUGS[topic])).toBe(topic);
  });

  it("never collide with a reserved segment or a market id", () => {
    for (const reserved of ["all", "create", "week", "month", MARKET_ID]) {
      expect(topicFromSlug(reserved)).toBeNull();
    }
  });

  it.each(["Sports", "greek life", "greek%20life", "", "sport"])(
    "%j names no topic",
    (slug) => {
      expect(topicFromSlug(slug)).toBeNull();
    },
  );
});

describe("Markets paths", () => {
  it.each(TOPICS)("%s builds and restores its canonical path", (_, topic) => {
    const expected = path("/markets", topic && SLUGS[topic]);
    expect(marketsPath(topic)).toBe(expected);
    expect(marketsTopic(expected)).toBe(topic);
    expect(unfilteredPath(expected)).toBe("/markets");
  });

  it.each([
    "/markets/all",
    "/markets/create",
    `/markets/${MARKET_ID}`,
    "/markets/sports/extra",
    "/leaderboard/sports",
    "/",
  ])("%s selects no topic", (pathname) => {
    expect(marketsTopic(pathname)).toBeNull();
  });

  it("leaves the create form and market detail out of the filtered view", () => {
    expect(unfilteredPath("/markets/create")).toBe("/markets/create");
    expect(unfilteredPath(`/markets/${MARKET_ID}`)).toBe(
      `/markets/${MARKET_ID}`,
    );
  });
});

describe("Markets sorting", () => {
  it.each(MARKET_SORTS)("%s is kept beside the topic", (sort) => {
    expect(marketsPath("Greek Life", sort)).toBe(
      `/markets/greek-life?sort=${sort}`,
    );
    expect(marketsPath(null, sort)).toBe(`/markets?sort=${sort}`);
    expect(marketSortFromParam(sort)).toBe(sort);
  });

  it.each([null, "", "default", "POOL-LOW"])("%j is the default", (param) => {
    expect(marketSortFromParam(param)).toBeNull();
  });
});

describe("Positions filters", () => {
  it.each(TOPICS)("%s round-trips with every status and sort", (_, topic) => {
    for (const status of POSITION_STATUSES) {
      for (const sort of [null, ...MARKET_SORTS]) {
        const filters = { topic, status, sort };
        const url = new URL(positionsPath("/portfolio", filters), "http://x");
        expect(url.pathname).toBe("/portfolio");
        expect(positionFilters(url.searchParams)).toEqual(filters);
      }
    }
  });

  it("leaves the defaults out and ignores unknown values", () => {
    expect(positionsPath("/profile", DEFAULT_POSITION_FILTERS)).toBe(
      "/profile",
    );
    expect(
      positionFilters(new URLSearchParams("topic=chess&status=won&sort=abc")),
    ).toEqual(DEFAULT_POSITION_FILTERS);
  });
});

describe("Leaderboard paths", () => {
  it("offers the three periods in order", () => {
    expect(BOARD_PERIODS).toEqual(PERIODS.map(([period]) => period));
  });

  describe.each(PERIODS)("%s", (period, segment) => {
    it.each(TOPICS)("%s builds and restores its canonical path", (_, topic) => {
      const slug = topic && SLUGS[topic];
      const expected = path("/leaderboard", segment, slug);
      const filters = { period, topic };
      expect(leaderboardPath(filters)).toBe(expected);
      expect(leaderboardFilters(expected)).toEqual(filters);
      expect(parseLeaderboardSegments(expected.split("/").slice(2))).toEqual(
        filters,
      );
      expect(unfilteredPath(expected)).toBe("/leaderboard");
    });

    it.each(TOPICS)("keeps %s when the period changes", (_, topic) => {
      const slug = topic && SLUGS[topic];
      const current = leaderboardFilters(path("/leaderboard", segment, slug));
      for (const [next, nextSegment] of PERIODS) {
        expect(leaderboardPath({ ...current, period: next })).toBe(
          path("/leaderboard", nextSegment, slug),
        );
      }
    });

    it.each(TOPICS)("keeps the period when %s is cleared", (_, topic) => {
      const slug = topic && SLUGS[topic];
      const current = leaderboardFilters(path("/leaderboard", segment, slug));
      expect(leaderboardPath({ ...current, topic: null })).toBe(
        path("/leaderboard", segment),
      );
    });
  });

  it.each(TOPICS)(
    "reads an explicit week with %s and drops it from the canonical path",
    (_, topic) => {
      const slug = topic && SLUGS[topic];
      const explicit = path("/leaderboard", "week", slug);
      const filters = { period: "weekly", topic };
      expect(parseLeaderboardSegments(explicit.split("/").slice(2))).toEqual(
        filters,
      );
      expect(leaderboardFilters(explicit)).toEqual(filters);
      expect(leaderboardPath({ period: "weekly", topic })).toBe(
        path("/leaderboard", slug),
      );
    },
  );

  it("reads all as the All time period", () => {
    expect(leaderboardFilters("/leaderboard/all")).toEqual({
      period: "all_time",
      topic: null,
    });
  });

  it.each([
    "unknown",
    "Sports",
    "sports/month",
    "month/all",
    "all/week",
    "week/week",
    "month/sports/extra",
    MARKET_ID,
  ])("rejects /leaderboard/%s", (rest) => {
    expect(parseLeaderboardSegments(rest.split("/"))).toBeNull();
    expect(leaderboardFilters(`/leaderboard/${rest}`)).toEqual({
      period: "weekly",
      topic: null,
    });
  });

  it("uses the defaults off the leaderboard", () => {
    expect(leaderboardFilters("/markets/month")).toEqual({
      period: "weekly",
      topic: null,
    });
    expect(unfilteredPath("/leaderboard/unknown")).toBe("/leaderboard/unknown");
  });
});
