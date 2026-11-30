import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import MarketDetail from "@/app/markets/[id]/detail-client";
import {
  backrollSummary,
  marketBackroll,
  responseBackroll,
} from "@/lib/backroll";
import { marketQuery } from "@/lib/query/queries/markets";
import type { Market } from "@/lib/types";

vi.mock("@/lib/query/queries/auth", () => ({
  useMe: () => ({
    user: {
      id: "admin",
      role: "admin",
      display_name: "Admin",
      tartan_coin_balance: 500,
      above_cap: true,
    },
  }),
}));

vi.mock("@/lib/SessionProvider", () => ({
  useSession: () => ({ isDemo: false }),
}));

const open = {
  id: "backrolled",
  title: "Backroll market",
  categories: ["All"],
  creator_id: "creator",
  status: "open",
  close_at: "2099-01-01T00:00:00Z",
  market_type: "binary",
  yes_pool_total: 30,
  no_pool_total: 20,
} as Market;

const record = {
  backrolled_at: "2026-11-29T15:00:00Z",
  backroll_cutoff_at: "2026-11-29T12:00:00Z",
  backroll_bets_cancelled: 2,
  backroll_total_refunded: 35,
};

function render(market: Market) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });
  client.setQueryData(marketQuery(market.id).queryKey, market);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MarketDetail, { id: market.id }),
    ),
  );
}

describe("backroll record", () => {
  it("is absent until the market has been backrolled", () => {
    expect(marketBackroll(open)).toBeNull();
  });

  it("reads the stored result and the API response the same way", () => {
    const stored = marketBackroll({ ...open, ...record });
    expect(stored).toEqual({
      betsCancelled: 2,
      totalRefunded: 35,
      cutoffAt: "2026-11-29T12:00:00Z",
    });
    expect(
      responseBackroll({
        market_id: open.id,
        bets_cancelled: 2,
        total_refunded: 35,
        new_close_at: "2026-11-29T12:00:00Z",
        backrolled_at: "2026-11-29T15:00:00Z",
        status: "open",
      }),
    ).toEqual(stored);
    expect(stored && backrollSummary(stored)).toBe(
      "Backroll complete: 2 bet(s) cancelled, 35 Tartan Coin(s) refunded.",
    );
  });
});

describe("backroll panel", () => {
  it("offers the backroll on a market that has not been backrolled", () => {
    const page = render(open);
    expect(page).toContain("Admin Backroll");
    expect(page).toContain("Cutoff Date/Time");
    expect(page).toContain("Also close market at cutoff date");
    expect(page).toMatch(
      /<button[^>]* disabled=""[^>]*>Execute Backroll<\/button>/,
    );
    expect(page).not.toContain("Backroll complete");
  });

  it.each(["open", "closed"] as const)(
    "shows the stored result and disables the action on a backrolled %s market",
    (status) => {
      const page = render({ ...open, ...record, status });
      expect(page).toContain(
        "Backroll complete: 2 bet(s) cancelled, 35 Tartan Coin(s) refunded.",
      );
      expect(page).toContain("A market can be backrolled only once.");
      expect(page).toMatch(
        /<button[^>]* disabled=""[^>]*>Backroll Complete<\/button>/,
      );
      expect(page).not.toContain("Cutoff Date/Time");
      expect(page).not.toContain("Also close market at cutoff date");
      expect(page).toContain(
        new Date(record.backroll_cutoff_at).toLocaleString("en-US", {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      );
      expect(page).not.toContain("Execute Backroll");
    },
  );
});
