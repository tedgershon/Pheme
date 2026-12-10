"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import {
  ActiveFilters,
  FilterPopover,
  SortSelect,
  TopicChips,
} from "@/components/filter-popover";
import { buildPriceHistory } from "@/components/hottest-market";
import { MarketCard, MarketStatusBadge } from "@/components/market-card";
import { getOutcomes, OutcomeRows } from "@/components/market-outcomes";
import { MarketTopicBadges } from "@/components/market-topic-badges";
import { ProbabilityChart } from "@/components/probability-chart";
import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { marketsPath, marketsTopic, pushFilterPath } from "@/lib/filter-paths";
import { marketPath } from "@/lib/market-paths";
import {
  MARKET_SORT_LABELS,
  marketSortFromParam,
  sortMarkets,
} from "@/lib/market-sort";
import {
  betsForMarketQuery,
  fullMarketsQuery,
  trendingMarketsQuery,
} from "@/lib/query/queries/markets";
import type { Market } from "@/lib/types";
import { getMarketPool, getMarketProbability, isMarketOpen } from "@/lib/types";
import { cn } from "@/lib/utils";

const SOFT_CARD =
  "rounded-xl border border-black/[0.06] bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_12px_-2px_rgba(0,0,0,0.06)] dark:border-white/10";

/**
 * The live dot for an open market. The carousel falls back to closed and
 * resolved markets when none is open, so name every other state.
 */
function TrendingStatus({ market }: { market: Market }) {
  if (isMarketOpen(market)) {
    return (
      <span className="glimmer-dot size-2.5 shrink-0 rounded-full bg-success" />
    );
  }
  switch (market.status) {
    case "open":
    case "closed":
      return <Badge variant="secondary">Closed</Badge>;
    case "resolved":
      return <Badge variant="secondary">Resolved</Badge>;
    default:
      return <MarketStatusBadge market={market} />;
  }
}

function TrendingMarkets() {
  const { data, isPending } = useQuery(trendingMarketsQuery(4));
  const [index, setIndex] = useState(0);
  const count = data?.length ?? 0;
  const activeIndex = Math.min(index, Math.max(0, count - 1));
  const activeMarket = data?.[activeIndex];
  const probability = activeMarket ? getMarketProbability(activeMarket) : 0;
  const totalVolume = activeMarket ? getMarketPool(activeMarket) : 0;

  // same key as the detail page and its SSR prefetch, so the cache is shared
  const { data: activeBets, isPending: betsPending } = useQuery({
    ...betsForMarketQuery(activeMarket?.id ?? ""),
    enabled: !!activeMarket && activeMarket.market_type === "binary",
  });
  const chartData =
    activeMarket?.market_type === "binary"
      ? buildPriceHistory(activeBets ?? [])
      : [];

  return (
    <section
      aria-labelledby="trending-heading"
      className={cn(SOFT_CARD, "flex min-w-0 flex-col gap-3 p-4")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="trending-heading" className="text-base font-semibold">
          Trending Markets
        </h2>
        {count > 1 && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous trending market"
              disabled={activeIndex === 0}
              onClick={() => setIndex(activeIndex - 1)}
            >
              <ChevronLeft />
            </Button>
            <span
              aria-live="polite"
              className="text-xs tabular-nums text-muted-foreground"
            >
              {activeIndex + 1} of {count}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next trending market"
              disabled={activeIndex === count - 1}
              onClick={() => setIndex(activeIndex + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      {isPending ? (
        <div className="flex items-center justify-center py-10">
          <Spinner className="size-6" />
        </div>
      ) : !data ? (
        // A failed refetch keeps showing the last list; only a failure with
        // nothing loaded lands here.
        <p role="alert" className="py-4 text-sm text-muted-foreground">
          Trending markets are unavailable.
        </p>
      ) : !activeMarket ? (
        // The list is empty only when no market is publicly listed.
        <p className="rounded-lg bg-muted/50 px-4 py-6 text-center text-sm text-muted-foreground">
          No markets yet.
        </p>
      ) : (
        <Link
          href={marketPath(activeMarket)}
          className="group grid gap-3 sm:grid-cols-[minmax(0,363fr)_minmax(0,372fr)]"
        >
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center gap-2">
              <TrendingStatus market={activeMarket} />
              <MarketTopicBadges categories={activeMarket.categories} max={2} />
            </div>
            <h3 className="text-xl leading-7 font-bold tracking-[-0.025em] group-hover:underline">
              {activeMarket.title}
            </h3>
            {activeMarket.description && (
              <p className="line-clamp-3 text-sm text-muted-foreground">
                {activeMarket.description}
              </p>
            )}
            <p className="flex items-center gap-1 text-sm text-muted-foreground tabular-nums">
              <TartanCoin size={14} />
              {totalVolume.toLocaleString()} pool
            </p>
            {activeMarket.market_type === "multichoice" ? (
              <OutcomeRows
                outcomes={getOutcomes(activeMarket).slice(0, 2)}
                className="mt-auto"
              />
            ) : (
              <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
                <span className="flex h-9 items-center justify-center rounded-[10px] bg-success text-sm font-bold text-success-foreground [box-shadow:0_4px_0_#123030]">
                  Yes {probability}%
                </span>
                <span className="flex h-9 items-center justify-center rounded-[10px] bg-danger text-sm font-bold text-danger-foreground [box-shadow:0_4px_0_#5e0b14]">
                  No {100 - probability}%
                </span>
              </div>
            )}
          </div>
          <div className="min-h-[200px] min-w-0">
            {activeMarket.market_type === "binary" && chartData.length > 0 ? (
              <ProbabilityChart data={chartData} />
            ) : (
              <div className="flex h-full w-full items-center justify-center rounded-lg bg-muted/40 py-3 text-sm text-muted-foreground">
                {activeMarket.market_type === "binary"
                  ? activeBets
                    ? "No bet history yet"
                    : betsPending
                      ? "Loading prediction history..."
                      : "Prediction history is unavailable."
                  : "Multichoice market"}
              </div>
            )}
          </div>
        </Link>
      )}
    </section>
  );
}

function NewestMarketChance({ market }: { market: Market }) {
  if (market.market_type === "binary") {
    const yes = getMarketProbability(market);
    return yes >= 50 ? (
      <span className="text-success">Yes {yes}%</span>
    ) : (
      <span className="text-danger">No {100 - yes}%</span>
    );
  }
  const leader = getOutcomes(market)[0];
  return leader?.pct != null
    ? `${leader.label} ${leader.pct}%`
    : "No predictions yet";
}

export function NewestMarkets({ markets }: { markets: Market[] }) {
  const newest = useMemo(() => {
    return [...markets]
      .filter(isMarketOpen)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )
      .slice(0, 3);
  }, [markets]);

  return (
    <section
      aria-labelledby="newest-heading"
      className={cn(SOFT_CARD, "flex min-w-0 flex-col gap-1 pt-4 pb-2")}
    >
      <h2 id="newest-heading" className="px-4 pb-2 text-base font-semibold">
        Newest Markets
      </h2>
      {newest.length === 0 ? (
        <p className="px-4 pb-2 text-sm text-muted-foreground">
          No new markets yet.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {newest.map((market) => (
            <li key={market.id} className="flex items-center gap-4 px-4 py-2">
              <div className="min-w-0 flex-1 space-y-1.5">
                <h3 className="text-sm font-semibold">
                  <Link href={marketPath(market)} className="hover:underline">
                    {market.title}
                  </Link>
                </h3>
                <MarketTopicBadges categories={market.categories} max={2} />
              </div>
              <div className="flex max-w-[45%] flex-col items-end gap-1">
                <span className="max-w-full text-right text-sm font-bold break-words tabular-nums">
                  <NewestMarketChance market={market} />
                </span>
                <Link
                  href={marketPath(market)}
                  aria-label={`Predict on ${market.title}`}
                  className={buttonVariants({ variant: "outline", size: "xs" })}
                >
                  Predict
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="flex items-center gap-2 text-xl leading-7 font-bold tracking-[-0.025em]">
      {title}
      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs leading-4 font-semibold tracking-normal text-muted-foreground tabular-nums">
        {count}
        <span className="sr-only"> markets</span>
      </span>
    </h2>
  );
}

export default function MarketsClient() {
  // The URL is the filter: /markets/<topic>, or /markets for All, with
  // ?sort= for an order other than the listing's own.
  const selectedCategory = marketsTopic(usePathname());
  const sort = marketSortFromParam(useSearchParams().get("sort"));
  const { data, isPending } = useQuery(fullMarketsQuery(selectedCategory));
  const filtered = data ?? [];

  function isPendingResolutionStatus(status: Market["status"]) {
    return status === "pending_resolution" || status === "disputed";
  }

  const sorted = sortMarkets(filtered, sort);
  const openMarkets = sorted.filter(isMarketOpen);
  const pendingResolutionMarkets = sorted.filter((m) =>
    isPendingResolutionStatus(m.status),
  );
  const closedMarkets = sorted.filter(
    (m) => !isMarketOpen(m) && !isPendingResolutionStatus(m.status),
  );
  const activeFilters = [
    selectedCategory,
    sort && MARKET_SORT_LABELS[sort],
  ].filter((label) => label !== null);

  return (
    <div className="space-y-6 pt-4 pb-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
            Markets
          </h1>
          <div className="flex items-center gap-3">
            <FilterPopover
              label="Filter markets"
              value={{ topic: selectedCategory, sort }}
              defaults={{ topic: null, sort: null }}
              activeCount={activeFilters.length}
              onApply={(next) =>
                pushFilterPath(marketsPath(next.topic, next.sort))
              }
            >
              {(draft, update) => (
                <>
                  <TopicChips
                    value={draft.topic}
                    onChange={(topic) => update({ topic })}
                  />
                  <SortSelect
                    value={draft.sort}
                    onChange={(next) => update({ sort: next })}
                    defaultLabel="Default"
                  />
                </>
              )}
            </FilterPopover>
            <Link
              href="/markets/create"
              className={cn(buttonVariants({ size: "lg" }), "px-4")}
            >
              Create Market
            </Link>
          </div>
        </div>
        <ActiveFilters
          labels={activeFilters}
          section="markets"
          onClear={() => pushFilterPath(marketsPath(null))}
        />
        {(!selectedCategory || data) && (
          <div
            className={
              selectedCategory
                ? "grid gap-3"
                : "grid items-start gap-3 lg:grid-cols-[2fr_1fr]"
            }
          >
            {!selectedCategory && <TrendingMarkets />}
            {data && <NewestMarkets markets={filtered} />}
          </div>
        )}
      </section>

      {isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-6" />
        </div>
      ) : !data ? (
        <p role="alert" className="text-sm text-muted-foreground">
          Market listings are unavailable.
        </p>
      ) : (
        <>
          <section className="space-y-3">
            <SectionTitle title="Open Markets" count={openMarkets.length} />
            {openMarkets.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open markets
                {selectedCategory ? ` in ${selectedCategory}` : ""} right now.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {openMarkets.map((market) => (
                  <MarketCard key={market.id} market={market} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <SectionTitle
              title="Markets Pending Resolution"
              count={pendingResolutionMarkets.length}
            />
            {pendingResolutionMarkets.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No markets are currently pending resolution.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {pendingResolutionMarkets.map((market) => (
                  <MarketCard key={market.id} market={market} />
                ))}
              </div>
            )}
          </section>

          {closedMarkets.length > 0 && (
            <section className="space-y-3">
              <SectionTitle
                title="Closed Markets"
                count={closedMarkets.length}
              />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {closedMarkets.map((market) => (
                  <MarketCard key={market.id} market={market} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
