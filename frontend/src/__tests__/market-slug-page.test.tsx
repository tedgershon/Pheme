import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MarketSlugClient from "@/app/markets/[id]/slug-client";
import { marketIdForSlugQuery, marketQuery } from "@/features/markets/queries";
import { ApiError, getMarket } from "@/lib/api";
import { invalidateAfterBet } from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import { betsForMarketQuery } from "@/lib/query/queries/markets";
import type { Market } from "@/lib/types";

// The client half of /markets/<slug>: the slug is resolved to the
// market's ID once, and the page then reads the same ID-keyed queries as
// before, so bets and resolutions refresh it through the existing invalidators.

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getMarket: vi.fn(),
}));

vi.mock("@/lib/query/queries/auth", () => ({
  useMe: () => ({
    user: {
      id: "viewer",
      role: "user",
      display_name: "Viewer",
      tartan_coin_balance: 500,
    },
  }),
}));

vi.mock("@/lib/SessionProvider", () => ({
  useSession: () => ({ isDemo: false }),
}));

const market = {
  id: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
  slug: "will-cmu-win-homecoming",
  title: "Will CMU win Homecoming?",
  categories: ["Sports"],
  status: "open",
  close_at: "2099-01-01",
  market_type: "binary",
  yes_pool_total: 30,
  no_pool_total: 20,
} as Market;

function settledClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });
}

function render(client: QueryClient, slug = market.slug) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MarketSlugClient, { slug }),
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolving a slug", () => {
  it("returns the market's ID and fills its ID-keyed record", async () => {
    vi.mocked(getMarket).mockResolvedValueOnce(market);
    const client = settledClient();
    const id = await client.fetchQuery(
      marketIdForSlugQuery(client, market.slug),
    );
    expect(id).toBe(market.id);
    expect(getMarket).toHaveBeenCalledWith(market.slug, expect.anything());
    expect(client.getQueryData(marketQuery(market.id).queryKey)).toBe(market);
  });

  it("is not refetched by market invalidations, which never change it", async () => {
    vi.mocked(getMarket).mockResolvedValueOnce(market);
    const client = settledClient();
    const resolved = marketIdForSlugQuery(client, market.slug);
    await client.fetchQuery(resolved);
    await invalidateAfterBet(client, market.id);
    expect(client.getQueryState(resolved.queryKey)?.isInvalidated).toBe(false);
    expect(
      client.getQueryState(queryKeys.markets.detail(market.id))?.isInvalidated,
    ).toBe(true);
  });
});

describe("the slug page", () => {
  it("shows loading until the slug resolves", () => {
    expect(render(settledClient())).toContain("Loading market");
  });

  it("renders the market page by ID once resolved", async () => {
    const client = settledClient();
    client.setQueryData(
      marketIdForSlugQuery(client, market.slug).queryKey,
      market.id,
    );
    client.setQueryData(marketQuery(market.id).queryKey, market);
    client.setQueryData(betsForMarketQuery(market.id).queryKey, []);
    expect(render(client)).toContain(market.title);
  });

  it.each([
    [404, "Market not found"],
    [503, "This market is unavailable right now."],
  ] as const)("a %s lookup shows %s", async (status, message) => {
    vi.mocked(getMarket).mockRejectedValueOnce(new ApiError(status, ""));
    const client = settledClient();
    await client.prefetchQuery(marketIdForSlugQuery(client, "hidden-market"));
    expect(render(client, "hidden-market")).toContain(message);
  });
});
