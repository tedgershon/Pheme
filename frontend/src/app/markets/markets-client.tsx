"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { CategoryFilter } from "@/features/market-topics/category-filter";
import { CATEGORIES } from "@/features/market-topics/taxonomy";
import {
  NewestMarkets,
  TrendingMarkets,
} from "@/features/markets/market-highlights";
import { MarketSections } from "@/features/markets/market-sections";
import {
  marketSortFromParam,
  sortMarkets,
} from "@/features/markets/market-sort";
import { MarketSortFilter } from "@/features/markets/market-sort-filter";
import { fullMarketsQuery } from "@/features/markets/queries";
import { marketsPath, marketsTopic, pushFilterPath } from "@/lib/filter-paths";
import { cn } from "@/lib/utils";

export default function MarketsClient() {
  // The URL is the filter: /markets/<topic>, or /markets for All, with
  // ?sort= for an order other than the listing's own.
  const selectedCategory = marketsTopic(usePathname());
  const sort = marketSortFromParam(useSearchParams().get("sort"));
  const { data, isPending } = useQuery(fullMarketsQuery(selectedCategory));
  const filtered = data ?? [];

  return (
    <div className="space-y-6 pt-4 pb-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
            Markets
          </h1>
          <Link
            href="/markets/create"
            className={cn(buttonVariants({ size: "lg" }), "px-4")}
          >
            Create Market
          </Link>
        </div>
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
        <div className="flex items-start gap-2">
          <CategoryFilter
            categories={CATEGORIES}
            selected={selectedCategory}
            onSelect={(category) => pushFilterPath(marketsPath(category, sort))}
          />
          <MarketSortFilter
            value={sort}
            onChange={(next) =>
              pushFilterPath(marketsPath(selectedCategory, next))
            }
          />
        </div>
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
        <MarketSections
          markets={sortMarkets(filtered, sort)}
          topic={selectedCategory}
        />
      )}
    </div>
  );
}
