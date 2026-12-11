// Portfolio's Positions and Transaction History previews and pages (#184).

import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizePositions } from "../portfolio-positions";
import { invalidateAfterClaim } from "../query/invalidators";
import { transactionsPageQuery } from "../query/queries/portfolio";
import {
  POSITIONS_PAGE_SIZE,
  PREVIEW_SIZE,
  pageWindow,
  type SectionView,
  slicePage,
  splitLookahead,
  TRANSACTIONS_PAGE_SIZE,
} from "../section-pages";
import type { Bet } from "../types";

vi.mock("../supabase", () => ({ supabase: null }));

const preview: SectionView = { expanded: false, page: 0 };
const expandedAt = (page: number): SectionView => ({ expanded: true, page });
const numbers = (count: number) => Array.from({ length: count }, (_, i) => i);

describe("slicePage", () => {
  it("previews five entries and offers more only past them", () => {
    expect(slicePage([], preview, 10)).toEqual({
      rows: [],
      page: 0,
      pageCount: 1,
      canExpand: false,
    });
    expect(slicePage(numbers(5), preview, 10)).toMatchObject({
      rows: numbers(5),
      canExpand: false,
    });
    expect(slicePage(numbers(6), preview, 10)).toMatchObject({
      rows: numbers(5),
      canExpand: true,
    });
  });

  it.each([
    [1, 1],
    [10, 1],
    [11, 2],
    [20, 2],
    [21, 3],
  ])("pages %i positions into %i pages of ten", (count, pageCount) => {
    const items = numbers(count);
    const pages = numbers(pageCount).map(
      (page) => slicePage(items, expandedAt(page), POSITIONS_PAGE_SIZE).rows,
    );
    expect(pages.flat()).toEqual(items);
    expect(pages.slice(0, -1).every((rows) => rows.length === 10)).toBe(true);
    expect(slicePage(items, expandedAt(0), POSITIONS_PAGE_SIZE).pageCount).toBe(
      pageCount,
    );
  });

  it("shows the last page when the list shrinks beneath the one asked for", () => {
    expect(slicePage(numbers(12), expandedAt(4), 10)).toMatchObject({
      rows: [10, 11],
      page: 1,
    });
    expect(slicePage([], expandedAt(2), 10)).toMatchObject({
      rows: [],
      page: 0,
      pageCount: 1,
    });
  });

  it("puts each market on one page with all its stakes, latest bet first", () => {
    // Newest first, as the API orders them: eleven markets, and repeated bets
    // on both sides of "m3", the latest of them newer than every other bet.
    const bet = (id: string, market: string, side: "YES" | "NO") =>
      ({
        id,
        user_id: "me",
        market_id: market,
        side,
        amount: 2,
        created_at: "2026-01-01T00:00:00Z",
      }) as Bet;
    const bets = [
      bet("b-latest", "m3", "NO"),
      ...numbers(11).map((i) => bet(`b${i}`, `m${i}`, "YES")),
      bet("b-old-yes", "m3", "YES"),
      bet("b-old-no", "m3", "NO"),
    ];
    const positions = summarizePositions(bets, "me");
    expect(positions.map((p) => p.marketId)).toEqual([
      "m3",
      ...numbers(11)
        .filter((i) => i !== 3)
        .map((i) => `m${i}`),
    ]);
    const [first, second] = [0, 1].map(
      (page) =>
        slicePage(positions, expandedAt(page), POSITIONS_PAGE_SIZE).rows,
    );
    expect(first).toHaveLength(10);
    expect(second.map((p) => p.marketId)).toEqual(["m10"]);
    expect(Object.fromEntries(first[0].stakes)).toEqual({
      YES: { side: "YES", optionId: undefined, amount: 4 },
      NO: { side: "NO", optionId: undefined, amount: 4 },
    });
  });
});

describe("transaction pages", () => {
  /** Serves `count` rows the way the API pages them. */
  function serve(
    count: number,
    { size, page }: { size: number; page: number },
  ) {
    const offset = page * size;
    return numbers(count).slice(offset, offset + size + 1);
  }

  it.each([
    [61, 5],
    [60, 4],
    [45, 3],
    [15, 1],
    [0, 1],
  ])("reaches all %i entries on %i pages of fifteen", (count, pages) => {
    const seen = [];
    for (let page = 0; ; page++) {
      const window = pageWindow(expandedAt(page), TRANSACTIONS_PAGE_SIZE);
      const { rows, hasNext } = splitLookahead(serve(count, window), 15);
      seen.push(...rows);
      if (!hasNext) {
        expect(page + 1).toBe(pages);
        break;
      }
    }
    expect(seen).toEqual(numbers(count));
  });

  it("previews five and knows whether more follow", () => {
    const window = pageWindow(preview, TRANSACTIONS_PAGE_SIZE);
    expect(window).toEqual({ size: PREVIEW_SIZE, page: 0 });
    expect(splitLookahead(serve(5, window), PREVIEW_SIZE).hasNext).toBe(false);
    expect(splitLookahead(serve(6, window), PREVIEW_SIZE)).toEqual({
      rows: numbers(5),
      hasNext: true,
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("asks the owner's ledger for one row past the page, with its filters", async () => {
    const rows = numbers(16).map((i) => ({ id: `t${i}` }));
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(rows)));
    vi.stubGlobal("fetch", fetch);
    const qc = new QueryClient();
    try {
      const query = transactionsPageQuery(
        { category: "markets" },
        { size: 15, page: 2 },
      );
      const page = await qc.fetchQuery(query);
      expect(page.rows).toHaveLength(15);
      expect(page.hasNext).toBe(true);
      const url = new URL(fetch.mock.calls[0][0]);
      expect(url.pathname).toBe("/api/transactions");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        category: "markets",
        limit: "16",
        offset: "30",
      });
      // A claim adds to the ledger, so every cached page refreshes.
      await invalidateAfterClaim(qc);
      expect(qc.getQueryState(query.queryKey)?.isInvalidated).toBe(true);
    } finally {
      qc.clear();
    }
  });
});
