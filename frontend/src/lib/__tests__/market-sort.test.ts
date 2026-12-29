import { describe, expect, it } from "vitest";
import {
  MARKET_SORTS,
  type MarketSort,
  popularThenNewest,
  type SortableMarket,
  sortMarkets,
} from "@/features/markets/market-sort";
import {
  filterPositions,
  summarizePositions,
  unsettledPositions,
} from "@/features/portfolio/portfolio-positions";
import type { Bet, MarketStatus, PositionMarket } from "../types";

function market(
  id: string,
  yes: number,
  no: number,
  fields: Partial<PositionMarket> = {},
): PositionMarket {
  return {
    id,
    slug: id,
    title: id,
    status: "open",
    created_at: "2026-01-01T00:00:00Z",
    close_at: "2027-01-01T00:00:00Z",
    categories: ["All"],
    market_type: "binary",
    yes_pool_total: yes,
    no_pool_total: no,
    options: [],
    ...fields,
  };
}

/** A legacy market; its Yes and No pools are never used. */
function multichoice(id: string, ...pools: number[]) {
  return market(id, 0, 0, {
    market_type: "multichoice",
    options: pools.map((pool_total, i) => ({
      id: `${id}-${i}`,
      market_id: id,
      label: `Option ${i}`,
      pool_total,
      sort_order: i,
      is_winner: null,
      created_at: "2026-01-01T00:00:00Z",
    })),
  });
}

const ids = (markets: SortableMarket[]) => markets.map((m) => m.id);

describe("popularThenNewest", () => {
  it("ranks the whole list when fewer than six markets are open", () => {
    const markets = [
      market("yes", 9, 0),
      multichoice("legacy", 100),
      market("both", 5, 6),
    ];
    expect(ids(popularThenNewest(markets))).toEqual(["both", "yes", "legacy"]);
  });

  it("breaks ties at sixth place and keeps the rest newest first after a pool change", () => {
    const newer = { created_at: "2026-02-01T00:00:00Z" };
    const markets = [
      market("new", 1, 0, newer),
      market("b", 5, 5, newer),
      market("a", 10, 0, newer),
      market("c", 0, 10),
      market("d", 20, 0),
      market("e", 20, 0, newer),
      market("f", 30, 0),
      market("g", 40, 0),
      market("h", 50, 0),
    ];
    expect(ids(popularThenNewest(markets))).toEqual([
      "h",
      "g",
      "f",
      "e",
      "d",
      "a",
      "b",
      "new",
      "c",
    ]);
    const refreshed = markets.map((m) =>
      m.id === "c" ? { ...m, no_pool_total: 60 } : m,
    );
    expect(ids(popularThenNewest(refreshed))).toEqual([
      "c",
      "h",
      "g",
      "f",
      "e",
      "d",
      "a",
      "b",
      "new",
    ]);
    expect(markets[0].id).toBe("new");
  });
});

describe("sortMarkets", () => {
  const listed = [
    market("even", 50, 50),
    multichoice("legacy", 30, 40),
    market("empty", 0, 0),
    market("all-no", 0, 10),
    market("all-yes", 20, 0),
  ];

  it.each<[MarketSort | null, string[]]>([
    [null, ["even", "legacy", "empty", "all-no", "all-yes"]],
    ["pool-low", ["empty", "all-no", "all-yes", "legacy", "even"]],
    ["pool-high", ["even", "legacy", "all-yes", "all-no", "empty"]],
    // A genuine 0% comes before markets with no percentage.
    ["yes", ["all-yes", "even", "all-no", "empty", "legacy"]],
    ["no", ["all-no", "even", "all-yes", "empty", "legacy"]],
  ])("orders by %s", (sort, expected) => {
    expect(ids(sortMarkets(listed, sort))).toEqual(expected);
  });

  it("orders by the closing instant, past dates included", () => {
    const markets = [
      market("next-year", 0, 0, { close_at: "2027-06-01T00:00:00+00:00" }),
      market("eastern", 0, 0, { close_at: "2026-05-31T23:00:00-04:00" }),
      market("utc", 0, 0, { close_at: "2026-06-01T01:00:00+00:00" }),
    ];
    const soonest = ["utc", "eastern", "next-year"];
    expect(ids(sortMarkets(markets, "closing-soon"))).toEqual(soonest);
    expect(ids(sortMarkets(markets, "closing-late"))).toEqual(
      soonest.reverse(),
    );
  });

  it("compares shares before rounding", () => {
    const markets = [market("49.6", 496, 504), market("50.4", 504, 496)];
    expect(ids(sortMarkets(markets, "yes"))).toEqual(["50.4", "49.6"]);
    expect(ids(sortMarkets(markets, "no"))).toEqual(["49.6", "50.4"]);
  });

  it.each(MARKET_SORTS)("breaks %s ties by newest, then ID", (sort) => {
    const markets = [
      market("c", 10, 10),
      market("a", 10, 10),
      market("b", 10, 10, { created_at: "2026-02-01T00:00:00Z" }),
    ];
    expect(ids(sortMarkets(markets, sort))).toEqual(["b", "a", "c"]);
  });
});

describe("filterPositions", () => {
  const all = { topic: null, status: "all", sort: null } as const;

  function positionsIn(...markets: (PositionMarket | string)[]) {
    // Newest bet first, as the API returns them; a bare ID has no market.
    const bets = markets.map(
      (m): Bet => ({
        id: typeof m === "string" ? m : m.id,
        user_id: "me",
        market_id: typeof m === "string" ? m : m.id,
        side: "YES",
        amount: 5,
        created_at: "2026-01-01T00:00:00Z",
        market: typeof m === "string" ? null : m,
        market_status: typeof m === "string" ? null : m.status,
      }),
    );
    return summarizePositions(bets, "me");
  }

  it("keeps a position open until its market settles", () => {
    const statuses: MarketStatus[] = [
      "open",
      "closed",
      "pending_resolution",
      "disputed",
      "admin_review",
      "resolved",
    ];
    const positions = positionsIn(
      ...statuses.map((status) => market(status, 1, 1, { status })),
      "unknown",
    );
    const shown = (status: "all" | "open" | "closed") =>
      filterPositions(positions, { ...all, status }).map((p) => p.marketId);
    expect(shown("all")).toEqual([...statuses, "unknown"]);
    expect(shown("open")).toEqual(statuses.slice(0, -1));
    expect(shown("closed")).toEqual(["resolved"]);
  });

  it("combines topic, status and the whole market's pool", () => {
    const sports = { categories: ["Sports", "Clubs"] };
    const positions = positionsIn(
      "unknown",
      market("small", 1, 1, sports),
      market("settled", 90, 9, { ...sports, status: "resolved" }),
      market("elsewhere", 500, 1, { categories: ["Dining"] }),
      market("large", 70, 2, sports),
    );
    const filters = {
      topic: "Sports",
      status: "open",
      sort: "pool-high",
    } as const;
    expect(filterPositions(positions, filters).map((p) => p.marketId)).toEqual([
      "large",
      "small",
    ]);
    expect(
      filterPositions(positions, { ...all, sort: "pool-low" }).at(-1)?.marketId,
    ).toBe("unknown");
  });
});

describe("unsettledPositions", () => {
  it("counts only known unsettled positions and preserves settled history", () => {
    const bets: Bet[] = [
      ...(["resolved", "open"] as const).map((status) => ({
        id: status,
        user_id: "me",
        market_id: status,
        side: "YES" as const,
        amount: status === "resolved" ? 80 : 20,
        created_at: "2026-01-01T00:00:00Z",
        market_status: status,
      })),
      {
        id: "unknown",
        user_id: "me",
        market_id: "unknown",
        side: "YES",
        amount: 100,
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    const positions = summarizePositions(bets, "me");

    expect(positions).toHaveLength(3);
    expect(unsettledPositions(positions).map((p) => p.marketId)).toEqual([
      "open",
    ]);
    expect(
      unsettledPositions(positions)
        .flatMap((p) => [...p.stakes.values()])
        .reduce((sum, stake) => sum + stake.amount, 0),
    ).toBe(20);
    expect(
      [
        ...(positions.find((p) => p.marketId === "resolved")?.stakes.values() ??
          []),
      ]
        .map((stake) => stake.amount)
        .reduce((sum, amount) => sum + amount, 0),
    ).toBe(80);
  });
});
