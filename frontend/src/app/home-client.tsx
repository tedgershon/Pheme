"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { SectionHeading, SectionLink } from "@/components/section-heading";
import { buttonVariants } from "@/components/ui/button";
import { LeaderboardHighlights } from "@/features/leaderboard/leaderboard-highlights";
import {
  FeaturedMarket,
  FeaturedMarketSkeleton,
} from "@/features/markets/hottest-market";
import { MarketCard } from "@/features/markets/market-card";
import { getMarketPool, isMarketOpen } from "@/features/markets/market-model";
import { hotMarketsQuery, marketsQuery } from "@/features/markets/queries";
import { PendingResolutionList } from "@/features/resolution/pending-resolution-list";
import type { Market } from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_POPULAR_MARKETS = 6;
const MAX_PENDING_RESOLUTION_MARKETS = 3;

export default function HomeClient() {
  const { data: markets, isPending, refetch } = useQuery(marketsQuery());
  const hot = useQuery(hotMarketsQuery());

  const allOpen = (markets ?? []).filter((market) => market.status === "open");
  const featured = hot.data?.find(isMarketOpen);
  // The featured market is already on screen, so the grid skips it. Popular
  // = most coins staked.
  const popularMarkets = allOpen
    .filter((market) => market.id !== featured?.id)
    .sort((a, b) => getMarketPool(b) - getMarketPool(a))
    .slice(0, MAX_POPULAR_MARKETS);
  const pendingResolutionMarkets = (markets ?? [])
    .filter((market) => market.status === "pending_resolution")
    .slice(0, MAX_PENDING_RESOLUTION_MARKETS);

  const showFeatured = Boolean(featured) || !hot.data;
  const hasPending = pendingResolutionMarkets.length > 0;

  return (
    <div className="space-y-6 pt-4 pb-8 sm:space-y-7">
      <h1 className="text-[28px] leading-tight font-extrabold tracking-[-0.03em] sm:text-[34px] sm:leading-[42px]">
        What&apos;s happening at CMU?
      </h1>

      {(showFeatured || hasPending) && (
        <div
          className={cn(
            "grid items-stretch gap-6",
            hasPending && showFeatured && "xl:grid-cols-[minmax(0,1fr)_21rem]",
          )}
        >
          {showFeatured && (
            <div className="min-w-0">
              {featured ? (
                <FeaturedMarket market={featured} />
              ) : hot.isError ? (
                <p
                  role="alert"
                  className="rounded-xl border bg-card p-6 text-sm"
                >
                  The featured market is unavailable right now.
                </p>
              ) : (
                <FeaturedMarketSkeleton />
              )}
            </div>
          )}
          {hasPending && (
            <PendingResolutionList markets={pendingResolutionMarkets} />
          )}
        </div>
      )}

      <LeaderboardHighlights />

      <section aria-labelledby="home-popular-heading" className="space-y-3">
        <SectionHeading
          id="home-popular-heading"
          title="Popular Markets"
          action={<SectionLink href="/markets">Browse all markets</SectionLink>}
        />
        <PopularMarkets
          isPending={isPending}
          failed={!isPending && !markets}
          onRetry={() => void refetch()}
          markets={popularMarkets}
          anyOpen={allOpen.length > 0}
        />
      </section>
    </div>
  );
}

function PopularMarkets({
  isPending,
  failed,
  onRetry,
  markets,
  anyOpen,
}: {
  isPending: boolean;
  failed: boolean;
  onRetry: () => void;
  markets: Market[];
  anyOpen: boolean;
}) {
  const grid = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

  if (isPending) {
    return (
      <div className={grid} aria-busy="true">
        <span className="sr-only">Loading markets…</span>
        {Array.from({ length: MAX_POPULAR_MARKETS }, (_, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
            key={i}
            aria-hidden="true"
            className="h-[216px] rounded-xl border bg-card motion-safe:animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (failed) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-6">
        <p role="alert" className="flex items-center gap-2 text-sm">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          Markets are unavailable right now.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className={buttonVariants({ variant: "outline" })}
        >
          Try again
        </button>
      </div>
    );
  }

  if (markets.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed bg-card p-6 sm:p-8">
        <h3 className="font-bold">
          {anyOpen
            ? "That's the only open market right now"
            : "No open markets right now"}
        </h3>
        <p className="text-sm text-muted-foreground">
          Have a question about campus? Be the first to propose one.
        </p>
        <Link href="/markets/create" className={buttonVariants()}>
          Create a Market
        </Link>
      </div>
    );
  }

  return (
    <div className={grid}>
      {markets.map((market) => (
        <div
          key={market.id}
          data-testid="home-open-market-card"
          className="min-w-0"
        >
          <MarketCard market={market} />
        </div>
      ))}
    </div>
  );
}
