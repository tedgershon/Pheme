"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronDown, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { type Confirmation, ConfirmDialog } from "@/components/confirm-dialog";
import { TartanCoin } from "@/components/tartan-coin";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { BettingPanel } from "@/features/betting/betting-panel";
import {
  buildMultiOptionPriceHistory,
  buildPriceHistory,
} from "@/features/betting/price-history";
import { betsForMarketQuery } from "@/features/betting/queries";
import { RecentActivity } from "@/features/betting/recent-activity";
import { BackrollPanel } from "@/features/market-backroll/backroll-panel";
import { MarketTopicBadges } from "@/features/market-topics/market-topic-badges";
import {
  getMarketProbability,
  isMarketOpen,
} from "@/features/markets/market-model";
import {
  getOptionColor,
  MultiProbabilityChart,
  ProbabilityChart,
} from "@/features/markets/probability-chart";
import { marketQuery } from "@/features/markets/queries";
import { ResolutionControls } from "@/features/resolution/resolution-controls";
import {
  DEADLINE_LABEL,
  getVoterRewardPool,
} from "@/features/resolution/resolution-stage";
import { useMarketResolution } from "@/features/resolution/use-market-resolution";
import { ApiError } from "@/lib/api";
import { marketPath } from "@/lib/market-paths";
import type { MarketOption } from "@/lib/types";
import { cn } from "@/lib/utils";

function getStatusLabel(status: string): string {
  switch (status) {
    case "pending_review":
      return "Pending Admin Approval";
    case "pending_resolution":
      return "Pending Resolution";
    default:
      return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

export function MarketLoading() {
  return (
    <output className="block text-sm text-muted-foreground">
      Loading market...
    </output>
  );
}

/** A market the viewer cannot load: missing, private to others, or an error. */
export function MarketUnavailable({ error }: { error: unknown }) {
  const notFound = error instanceof ApiError && error.status === 404;
  return (
    <div className="space-y-4 py-12 text-center">
      <h1 className="text-2xl font-bold">
        {notFound
          ? "Market not found"
          : "This market is unavailable right now."}
      </h1>
      <Link href="/" className="text-primary underline">
        Back to markets
      </Link>
    </div>
  );
}

export default function MarketDetailClient({ id }: { id: string }) {
  const {
    data: market,
    dataUpdatedAt: marketUpdatedAt,
    isPending: marketPending,
    error: marketError,
  } = useQuery(marketQuery(id));
  const { data: marketBets, isPending: betsLoading } = useQuery(
    betsForMarketQuery(id),
  );
  const resolution = useMarketResolution(id, market, marketUpdatedAt);
  const { votingEndsAt, communityCountdown } = resolution;

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [chartOptionDropdownOpen, setChartOptionDropdownOpen] = useState(false);
  const [visibleOptionIds, setVisibleOptionIds] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  // A link by UUID, from before slugs, shows the market's slug path. The
  // server redirects public markets; this covers ones only the viewer can see.
  const pathname = usePathname();
  const legacyPath = market ? marketPath({ id: market.id }) : null;
  const slugPath = market?.slug ? marketPath(market) : null;
  useEffect(() => {
    if (slugPath && pathname?.toLowerCase() === legacyPath) {
      window.history.replaceState(null, "", slugPath);
    }
  }, [legacyPath, slugPath, pathname]);

  const isMultichoice = market?.market_type === "multichoice";
  const marketOptions = market?.options ?? [];
  const mcTotalPool = marketOptions.reduce((s, o) => s + o.pool_total, 0);
  const sortedOptions = useMemo(
    () => [...marketOptions].sort((a, b) => b.pool_total - a.pool_total),
    [marketOptions],
  );
  const multiChartData = useMemo(
    () =>
      isMultichoice
        ? buildMultiOptionPriceHistory(marketOptions, marketBets ?? [])
        : [],
    [isMultichoice, marketOptions, marketBets],
  );

  useEffect(() => {
    if (
      isMultichoice &&
      marketOptions.length > 0 &&
      visibleOptionIds.length === 0
    ) {
      const sorted = [...marketOptions].sort(
        (a, b) => b.pool_total - a.pool_total,
      );
      setVisibleOptionIds(sorted.slice(0, 3).map((o) => o.id));
    }
  }, [isMultichoice, marketOptions, visibleOptionIds.length]);

  if (!market) {
    return marketPending ? (
      <MarketLoading />
    ) : (
      <MarketUnavailable error={marketError} />
    );
  }

  const probability = getMarketProbability(market);
  const total = market.yes_pool_total + market.no_pool_total;
  const chartData = buildPriceHistory(marketBets ?? []);
  const isOpen = isMarketOpen(market);
  const voterRewardPool = getVoterRewardPool(market);

  function toggleChartOption(optId: string) {
    setVisibleOptionIds((prev) =>
      prev.includes(optId) ? prev.filter((i) => i !== optId) : [...prev, optId],
    );
  }

  function getOptionPct(opt: MarketOption) {
    return mcTotalPool > 0
      ? Math.round((opt.pool_total / mcTotalPool) * 100)
      : 0;
  }

  const closesAt = new Date(market.close_at).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      {confirmation && (
        <ConfirmDialog
          confirmation={confirmation}
          onClose={() => setConfirmation(null)}
        />
      )}

      <Link
        href="/markets"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Back to markets
      </Link>

      <div className="space-y-2">
        <MarketTopicBadges categories={market.categories} />
        <h1 className="text-2xl leading-[33px] font-bold tracking-[-0.025em]">
          {market.title}
        </h1>
        <p className="text-sm text-muted-foreground">{market.description}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <Card size="sm">
            <CardHeader className="flex flex-row items-center justify-between pb-0">
              <span className="text-base font-bold">Probability</span>
              {!isMultichoice && (
                <span className="text-2xl font-bold text-success">
                  {probability}%
                </span>
              )}
            </CardHeader>
            <CardContent>
              {!marketBets ? (
                <output className="block text-sm text-muted-foreground">
                  {betsLoading
                    ? "Loading prediction history..."
                    : "Prediction history is unavailable."}
                </output>
              ) : isMultichoice ? (
                multiChartData.length > 1 ? (
                  <div className="space-y-2">
                    <div className="h-[280px]">
                      <MultiProbabilityChart
                        options={marketOptions}
                        data={multiChartData}
                        visibleOptionIds={visibleOptionIds}
                      />
                    </div>
                    <div className="relative">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          setChartOptionDropdownOpen(!chartOptionDropdownOpen)
                        }
                      >
                        Showing {visibleOptionIds.length} of{" "}
                        {marketOptions.length} options
                        <ChevronDown className="size-3" />
                      </button>
                      {chartOptionDropdownOpen && (
                        <div className="absolute left-0 top-full z-10 mt-1 w-56 rounded-lg border bg-card p-2 shadow-md">
                          {marketOptions.map((opt, idx) => (
                            <label
                              key={opt.id}
                              className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={visibleOptionIds.includes(opt.id)}
                                onChange={() => toggleChartOption(opt.id)}
                                className="rounded border-border"
                              />
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{
                                  backgroundColor: getOptionColor(idx),
                                }}
                              />
                              <span className="truncate">{opt.label}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex h-[280px] items-center justify-center text-muted-foreground">
                    Not enough activity for a chart yet
                  </div>
                )
              ) : chartData.length > 1 ? (
                <div className="h-[280px]">
                  <ProbabilityChart data={chartData} />
                </div>
              ) : (
                <div className="flex h-[280px] items-center justify-center text-muted-foreground">
                  Not enough activity for a chart yet
                </div>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader className="pb-0">
              <span className="text-base font-bold">Market info</span>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-medium">{getStatusLabel(market.status)}</dd>
                {market.status === "resolved" && market.resolved_outcome && (
                  <>
                    <dt className="text-muted-foreground">Outcome</dt>
                    <dd className="font-medium">
                      {market.resolved_outcome === "AMBIGUOUS"
                        ? "Ambiguous (all stakes refunded)"
                        : market.resolved_outcome}
                    </dd>
                  </>
                )}
                {isMultichoice && (
                  <>
                    <dt className="text-muted-foreground">Market Type</dt>
                    <dd className="font-medium">
                      Multiple Choice (
                      {market.multichoice_type === "exclusive"
                        ? "Exclusive"
                        : "Non-Exclusive"}
                      )
                    </dd>
                  </>
                )}
                {votingEndsAt && (
                  <>
                    <dt className="text-muted-foreground">
                      {DEADLINE_LABEL.disputed}
                    </dt>
                    <dd className="font-medium">
                      {votingEndsAt.toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">Closes</dt>
                <dd className="font-medium">{closesAt}</dd>
                <dt className="text-muted-foreground">Total Pool</dt>
                <dd className="inline-flex items-center gap-0.5 font-medium">
                  <TartanCoin size={14} />
                  {isMultichoice
                    ? mcTotalPool.toLocaleString()
                    : total.toLocaleString()}
                </dd>
                {isMultichoice ? (
                  <>
                    <dt className="col-span-2 mt-2 text-muted-foreground font-medium">
                      Option Pools
                    </dt>
                    {sortedOptions.map((opt) => (
                      <div
                        key={opt.id}
                        className="col-span-2 flex items-center justify-between"
                      >
                        <span
                          className={cn(
                            "flex items-center gap-1.5 text-sm",
                            market.status === "resolved" &&
                              opt.is_winner === true &&
                              "text-success font-semibold",
                            market.status === "resolved" &&
                              opt.is_winner === false &&
                              "text-muted-foreground line-through",
                          )}
                        >
                          {market.status === "resolved" &&
                            opt.is_winner === true && (
                              <Check className="size-3.5 text-success" />
                            )}
                          {market.status === "resolved" &&
                            opt.is_winner === false && (
                              <X className="size-3.5 text-danger" />
                            )}
                          {opt.label}
                        </span>
                        <span className="inline-flex items-center gap-1 text-sm font-medium">
                          <TartanCoin size={14} />
                          {opt.pool_total.toLocaleString()}
                          <span className="text-xs text-muted-foreground">
                            ({getOptionPct(opt)}%)
                          </span>
                        </span>
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <dt className="text-muted-foreground">Yes Pool</dt>
                    <dd className="inline-flex items-center gap-0.5 font-medium text-success">
                      <TartanCoin size={14} />
                      {market.yes_pool_total.toLocaleString()}
                    </dd>
                    <dt className="text-muted-foreground">No Pool</dt>
                    <dd className="inline-flex items-center gap-0.5 font-medium text-danger">
                      <TartanCoin size={14} />
                      {market.no_pool_total.toLocaleString()}
                    </dd>
                  </>
                )}
                {communityCountdown && (
                  <>
                    <dt className="text-muted-foreground">Voter Reward Pool</dt>
                    <dd className="inline-flex items-center gap-0.5 font-medium">
                      <TartanCoin size={14} />
                      {voterRewardPool.toLocaleString()}
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">Resolution</dt>
                <dd className="col-span-1 font-medium">
                  {market.resolution_criteria}
                </dd>
                {market.link && (
                  <>
                    <dt className="text-muted-foreground">Source Link</dt>
                    <dd className="font-medium">
                      <a
                        href={market.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <ExternalLink className="size-3.5" />
                        View Source
                      </a>
                    </dd>
                  </>
                )}
              </dl>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card size="sm">
            <CardHeader className="pb-0">
              <h2 className="text-base font-bold">Place a bet</h2>
            </CardHeader>
            <CardContent className="space-y-3">
              {actionError && (
                <p role="alert" className="text-xs font-medium text-danger">
                  {actionError}
                </p>
              )}
              {actionSuccess && (
                <p className="text-xs font-medium text-success">
                  {actionSuccess}
                </p>
              )}

              {isMultichoice || isOpen ? (
                <BettingPanel
                  marketId={id}
                  market={market}
                  onError={setActionError}
                  onSuccess={setActionSuccess}
                />
              ) : (
                <ResolutionControls
                  marketId={id}
                  market={market}
                  resolution={resolution}
                  voterRewardPool={voterRewardPool}
                  onError={setActionError}
                  onSuccess={setActionSuccess}
                  onConfirmRequest={setConfirmation}
                />
              )}
            </CardContent>
          </Card>

          <RecentActivity
            bets={marketBets}
            loading={betsLoading}
            options={marketOptions}
          />

          <BackrollPanel market={market} onConfirmRequest={setConfirmation} />
        </div>
      </div>
    </div>
  );
}
