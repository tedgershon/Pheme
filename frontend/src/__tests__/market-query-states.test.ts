import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import HomeClient from "@/app/home-client";
import MarketDetail from "@/app/markets/[id]/detail-client";
import HomePage from "@/app/page";
import PortfolioPage from "@/app/portfolio/page";
import { betsForMarketQuery } from "@/features/betting/queries";
import {
  hotMarketsQuery,
  marketQuery,
  marketsQuery,
} from "@/features/markets/queries";
import {
  portfolioQuery,
  transactionsPageQuery,
} from "@/features/portfolio/queries";
import {
  pageWindow,
  TRANSACTIONS_PAGE_SIZE,
} from "@/features/portfolio/section-pages";
import {
  disputeEligibilityQuery,
  disputeQuery,
  disputeSubmissionsQuery,
  disputeVoteTallyQuery,
} from "@/features/resolution/queries";
import { ResolutionCard } from "@/features/resolution/resolution-card";
import { ApiError, getHotMarkets, listMarkets } from "@/lib/api";
import type { Bet, Market } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getHotMarkets: vi.fn(),
  listMarkets: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/portfolio",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/query/queries/auth", () => ({
  useMe: () => ({
    user: {
      id: "viewer",
      role: "user",
      display_name: "Viewer",
      tartan_coin_balance: 500,
      above_cap: true,
    },
  }),
}));

vi.mock("@/lib/SessionProvider", () => ({
  useSession: () => ({ isDemo: false }),
}));

vi.mock("@/features/markets/hottest-market", () => ({
  FeaturedMarket: ({ market }: { market: Market }) =>
    createElement("h2", null, `Featured: ${market.title}`),
  FeaturedMarketSkeleton: () =>
    createElement("p", null, "Loading featured market"),
}));

vi.mock("@/features/markets/market-card", () => ({
  MarketCard: ({ market }: { market: Market }) =>
    createElement("p", null, market.title),
}));

const general = {
  id: "general",
  title: "General list market",
  categories: ["All"],
  status: "open",
  close_at: "2099-01-01",
} as Market;
const ranked = { ...general, id: "ranked", title: "Ranked market" };

function render(
  client: QueryClient,
  page: ReactElement = createElement(HomeClient),
) {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, page),
  );
}

function settledClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });
}

describe("home rankings", () => {
  it.each(["pending", "empty", "failure"] as const)(
    "keeps the general market visible when ranking is %s",
    async (state) => {
      const client = settledClient();
      client.setQueryData(marketsQuery().queryKey, [general]);
      if (state === "empty")
        client.setQueryData(hotMarketsQuery().queryKey, []);
      if (state === "failure") {
        vi.mocked(getHotMarkets).mockRejectedValueOnce(
          new Error("ranking down"),
        );
        await client.prefetchQuery(hotMarketsQuery());
      }
      const page = render(client);
      expect(page).toContain(general.title);
      expect(page).not.toContain(`Featured: ${general.title}`);
      expect(page.includes("Loading featured market")).toBe(
        state === "pending",
      );
      expect(page.includes("The featured market is unavailable")).toBe(
        state === "failure",
      );
    },
  );

  it("hydrates the independent ranking when the general-list prefetch fails", async () => {
    vi.mocked(listMarkets).mockRejectedValue(new Error("list down"));
    vi.mocked(getHotMarkets).mockResolvedValueOnce([ranked]);
    const page = render(new QueryClient(), await HomePage());
    expect(page).toContain(`Featured: ${ranked.title}`);
    expect(page).toContain("Loading markets");
  });
});

describe("market detail", () => {
  const detail = createElement(MarketDetail, { id: general.id });

  it("distinguishes pending, a 404 and an outage", async () => {
    const client = settledClient();
    expect(render(client, detail)).toContain("Loading market");
    for (const [status, message] of [
      [404, "Market not found"],
      [503, "This market is unavailable"],
    ] as const) {
      await client.prefetchQuery({
        ...marketQuery(general.id),
        queryFn: () => Promise.reject(new ApiError(status, "")),
      });
      expect(render(client, detail)).toContain(message);
    }
  });

  it("keeps the market visible when prediction history fails", async () => {
    const client = settledClient();
    client.setQueryData(marketQuery(general.id).queryKey, {
      ...general,
      market_type: "binary",
      yes_pool_total: 30,
      no_pool_total: 20,
    });
    await client.prefetchQuery({
      ...betsForMarketQuery(general.id),
      queryFn: () => Promise.reject(new Error("bets down")),
    });
    const page = render(client, detail);
    expect(page).toContain(general.title);
    expect(page).toContain("Prediction history is unavailable.");
    expect(page).toContain("Recent activity is unavailable.");
    expect(page).not.toContain("No activity yet.");
  });

  it.each([
    { tallyVoted: false, eligibilityVoted: true },
    { tallyVoted: true, eligibilityVoted: false },
    { tallyVoted: true, eligibilityVoted: true },
  ])(
    "keeps the dispute card and detail consistent when tallyVoted=$tallyVoted and eligibilityVoted=$eligibilityVoted",
    ({ tallyVoted, eligibilityVoted }) => {
      const client = settledClient();
      const market: Market = {
        ...general,
        status: "disputed",
        creator_id: "creator",
        market_type: "binary",
        voting_ends_at: "2099-01-01",
        yes_pool_total: 30,
        no_pool_total: 20,
      };
      client.setQueryData(marketQuery(market.id).queryKey, market);
      client.setQueryData(disputeVoteTallyQuery(market.id).queryKey, {
        yes: 0,
        no: tallyVoted ? 1 : 0,
        vote: tallyVoted ? "NO" : null,
      });
      client.setQueryData(disputeEligibilityQuery(market.id).queryKey, {
        is_creator: false,
        is_bettor: false,
        can_vote: !eligibilityVoted,
        vote: eligibilityVoted ? "NO" : null,
      });

      const card = render(
        client,
        createElement(ResolutionCard, {
          market,
          userId: "viewer",
          isDemo: false,
        }),
      );
      const page = render(client, detail);
      expect(card).toContain("You voted No");
      expect(card).not.toMatch(/>Vote (Yes|No)</);
      expect(page).toContain("You voted NO");
      expect(page).toMatch(/<button[^>]* disabled=""[^>]*>Vote YES<\/button>/);
      expect(page).toMatch(/<button[^>]* disabled=""[^>]*>Vote NO<\/button>/);
      if (tallyVoted) {
        expect(card).toContain("0 Yes votes, 1 No votes");
        expect(page).toContain("NO votes: 1");
      } else {
        expect(card).not.toContain("0 Yes votes, 0 No votes");
        expect(page).not.toContain("NO votes: 0");
      }
    },
  );

  it("keeps dispute voting disabled and omits unknown counts and concern actions", async () => {
    const client = settledClient();
    client.setQueryData(marketQuery(general.id).queryKey, {
      ...general,
      status: "disputed",
      market_type: "binary",
      yes_pool_total: 30,
      no_pool_total: 20,
    });
    client.setQueryData(disputeQuery(general.id).queryKey, {
      id: "dispute",
      market_id: general.id,
      voting_deadline: "2099-01-01",
      resolved_by_admin: false,
      created_at: "2026-01-01",
    });
    await Promise.all(
      [
        disputeEligibilityQuery(general.id),
        disputeSubmissionsQuery(general.id),
        disputeVoteTallyQuery(general.id),
      ].map(({ queryKey }) =>
        client.prefetchQuery({
          queryKey,
          queryFn: () => Promise.reject(new Error("dispute data down")),
        }),
      ),
    );
    const page = render(client, detail);
    expect(page).toContain("Dispute votes are unavailable.");
    expect(page).toContain("Submitted concerns are unavailable.");
    expect(page).not.toContain("YES votes: ");
    expect(page).not.toContain("Submit Concern");
    expect(page).toMatch(/<button[^>]* disabled=""[^>]*>Vote YES<\/button>/);
    expect(page).toMatch(/<button[^>]* disabled=""[^>]*>Vote NO<\/button>/);
  });
});

it("retains a known portfolio position when market and transaction lookups fail", async () => {
  const client = settledClient();
  const bet = {
    id: "position",
    user_id: "viewer",
    market_id: general.id,
    side: "YES",
    amount: 165,
  } as Bet;
  client.setQueryData(portfolioQuery().queryKey, [bet]);
  await Promise.all([
    client.prefetchQuery({
      ...marketQuery(general.id),
      queryFn: () => Promise.reject(new Error("markets down")),
    }),
    client.prefetchQuery({
      // The preview, as the page first asks for it.
      ...transactionsPageQuery(
        {},
        pageWindow({ expanded: false, page: 0 }, TRANSACTIONS_PAGE_SIZE),
      ),
      queryFn: () => Promise.reject(new Error("transactions down")),
    }),
  ]);
  const page = render(client, createElement(PortfolioPage));
  expect(page).toContain(`href="/markets/${general.id}"`);
  expect(page).toContain("Market details unavailable");
  expect(page).toContain("165");
  expect(page).toContain("Transaction history is unavailable.");
  expect(page).not.toContain("No positions yet.");
});
