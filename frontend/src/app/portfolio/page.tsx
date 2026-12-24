"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  CAP_REACHED_MESSAGE,
  DAILY_CLAIM_CAP,
  spendForFullClaimMessage,
} from "@/features/daily-claim/daily-claim";
import { useClaimDaily } from "@/features/daily-claim/use-claim-daily";
import { useDailyClaimState } from "@/features/daily-claim/use-daily-claim-state";
import {
  findMyStanding,
  formatPoints,
  pointsTone,
} from "@/features/leaderboard/points";
import { pointsLeaderboardQuery } from "@/features/leaderboard/queries";
import { marketTopics } from "@/features/market-topics/taxonomy";
import {
  filterPositions,
  unsettledPositions,
} from "@/features/portfolio/portfolio-positions";
import {
  PositionFilter,
  usePositionFilters,
} from "@/features/portfolio/position-filter";
import { PositionStakes } from "@/features/portfolio/position-stakes";
import { proposedMarketsQuery } from "@/features/portfolio/queries";
import {
  SectionPager,
  useSectionView,
} from "@/features/portfolio/section-pager";
import {
  POSITIONS_PAGE_SIZE,
  slicePage,
} from "@/features/portfolio/section-pages";
import { TransactionHistory } from "@/features/portfolio/transaction-history";
import { usePositions } from "@/features/portfolio/use-positions";
import { primaryName } from "@/features/profile/public-name";
import { parseApiError } from "@/lib/api";
import { marketPath } from "@/lib/market-paths";
import { useMe } from "@/lib/query/queries/auth";
import type { Market } from "@/lib/types";
import { cn } from "@/lib/utils";

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function PortfolioPage() {
  const { user } = useMe();
  const {
    positions,
    isPending: positionsPending,
    marketsPending,
  } = usePositions(user.id);
  const { filters, activeCount } = usePositionFilters();
  const positionsSection = useRef<HTMLElement>(null);
  const positionsListId = useId();
  // Changing a filter goes back to the first page; the preview stays put.
  const positionsView = useSectionView(JSON.stringify(filters));
  const { data: proposedMarkets, isPending: proposedPending } = useQuery(
    proposedMarketsQuery(),
  );

  const claim = useClaimDaily();
  const claimState = useDailyClaimState();
  const [claimError, setClaimError] = useState<string | null>(null);
  const [expandedProposedId, setExpandedProposedId] = useState<string | null>(
    null,
  );
  const [showAllProposed, setShowAllProposed] = useState(false);

  async function handleClaim() {
    if (claimState.kind !== "available" || claim.isPending) return;
    setClaimError(null);
    try {
      await claim.mutateAsync();
    } catch (err) {
      const { message } = parseApiError(
        err,
        "Failed to claim. Try again later.",
      );
      setClaimError(message);
    }
  }

  // Filtered and ordered in full, a market to an entry, before it is paged.
  const shownPositions = positions && filterPositions(positions, filters);
  const positionsPage =
    shownPositions &&
    slicePage(shownPositions, positionsView.view, POSITIONS_PAGE_SIZE);
  const openPositions = positions && unsettledPositions(positions);
  const activeBets = openPositions
    ?.flatMap((position) => [...position.stakes.values()])
    .reduce((sum, stake) => sum + stake.amount, 0);
  const visibleProposedMarkets = showAllProposed
    ? proposedMarkets
    : proposedMarkets?.slice(0, 3);

  return (
    <div className="space-y-8 pt-4 pb-10">
      <section className="space-y-1">
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Portfolio
        </h1>
        <p className="text-sm text-muted-foreground">
          {primaryName(user)} ({user.andrew_id})
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label="Balance">
          <p className="flex items-center gap-1.5 text-2xl leading-8 font-extrabold tracking-[-0.02em] tabular-nums">
            <TartanCoin size={22} />
            {user.tartan_coin_balance.toLocaleString()}
          </p>
          {claimState.kind === "available" ? (
            <div className="mt-auto space-y-1.5 pt-1">
              {claimError && (
                <p role="alert" className="text-xs text-destructive">
                  {claimError}
                </p>
              )}
              <Button
                size="sm"
                className="w-full"
                onClick={handleClaim}
                disabled={claim.isPending}
              >
                {claim.isPending ? (
                  <Spinner />
                ) : (
                  `Claim ${claimState.amount.toLocaleString()} Daily Tartan Coins`
                )}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {claimState.kind === "claimed"
                ? user.tartan_coin_balance < DAILY_CLAIM_CAP
                  ? "Spendable now · Claimed! Come back tomorrow."
                  : "Spendable now · Claimed today."
                : claimState.kind === "cap"
                  ? `Spendable now · ${CAP_REACHED_MESSAGE} ${spendForFullClaimMessage(claimState.spendForFullClaim)}`
                  : "Spendable now"}
            </p>
          )}
        </StatCard>
        <StatCard label="In open bets">
          <p className="flex items-center gap-1.5 text-2xl leading-8 font-extrabold tracking-[-0.02em] tabular-nums">
            <TartanCoin size={22} />
            {activeBets?.toLocaleString() ??
              (positionsPending ? "…" : "Unavailable")}
          </p>
          <p className="text-xs text-muted-foreground">
            {openPositions
              ? `Across ${openPositions.length} ${openPositions.length === 1 ? "position" : "positions"}`
              : positionsPending
                ? "Loading positions..."
                : "Positions are unavailable."}
          </p>
        </StatCard>
        <WeeklyPointsCard userId={user.id} />
      </div>

      <section
        ref={positionsSection}
        id="positions"
        className="space-y-3 scroll-mt-20"
      >
        {/* The count is last, so its changing width never moves the icon. */}
        <div className="flex items-center gap-2">
          <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
            Positions
          </h2>
          <PositionFilter />
          {shownPositions && (
            <span
              data-testid="positions-count"
              className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs leading-4 font-semibold text-muted-foreground tabular-nums"
            >
              {activeCount > 0
                ? `${shownPositions.length} of ${positions.length}`
                : positions.length}
              <span className="sr-only"> positions</span>
            </span>
          )}
        </div>
        {!positionsPage ? (
          <output className="block text-sm text-muted-foreground">
            {positionsPending
              ? "Loading positions..."
              : "Positions are unavailable."}
          </output>
        ) : positionsPage.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {positions.length === 0
              ? "No positions yet."
              : marketsPending
                ? "Loading positions..."
                : "No positions match these filters."}
          </p>
        ) : (
          <div
            id={positionsListId}
            className="divide-y divide-border rounded-xl border border-border bg-card"
          >
            {positionsPage.rows.map((position) => (
              <Link
                key={position.marketId}
                href={marketPath({
                  id: position.marketId,
                  slug: position.slug,
                })}
                className="block space-y-1 px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <p className="text-sm leading-snug font-medium">
                  {position.title ??
                    (marketsPending
                      ? "Loading market..."
                      : "Market details unavailable")}
                </p>
                <PositionStakes position={position} showProbability />
              </Link>
            ))}
          </div>
        )}
        {positionsPage && (
          <SectionPager
            noun="positions"
            listId={positionsListId}
            section={positionsSection}
            view={{
              expanded: positionsView.view.expanded,
              page: positionsPage.page,
            }}
            canExpand={positionsPage.canExpand}
            pageCount={positionsPage.pageCount}
            onToggle={positionsView.toggle}
            onPage={positionsView.goTo}
            // The list's 1px border sits before its rows' padding.
            className="pl-[calc(1rem+1px)]"
          />
        )}
      </section>

      {!proposedMarkets && (
        <section className="space-y-3">
          <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
            Proposed Markets
          </h2>
          <output className="block text-sm text-muted-foreground">
            {proposedPending
              ? "Loading proposed markets..."
              : "Proposed markets are unavailable."}
          </output>
        </section>
      )}
      {proposedMarkets && proposedMarkets.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
            Proposed Markets
          </h2>
          <div className="grid gap-1.5">
            {visibleProposedMarkets?.map((market) => {
              const isExpanded = expandedProposedId === market.id;
              const isDenied = market.status === "denied";
              const reviewNotes = (
                market as Market & { review_notes?: string | null }
              ).review_notes;
              return (
                <Card key={market.id} size="sm">
                  <CardContent className="!p-0">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-muted/40"
                      onClick={() =>
                        setExpandedProposedId(isExpanded ? null : market.id)
                      }
                    >
                      <div className="flex-1 space-y-0">
                        <p className="text-sm font-medium leading-tight">
                          {market.title}
                        </p>
                        {isDenied ? (
                          <Badge variant="destructive">Denied</Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-warning bg-warning-foreground text-warning"
                          >
                            Pending Approval
                          </Badge>
                        )}
                        {isDenied ? (
                          reviewNotes && (
                            <p className="text-xs leading-tight text-muted-foreground line-clamp-2">
                              {reviewNotes}
                            </p>
                          )
                        ) : (
                          <p className="text-xs leading-tight text-muted-foreground">
                            An admin will approve or deny it.
                          </p>
                        )}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="border-t px-3 py-1.5">
                        <div className="grid gap-1.5 md:grid-cols-2">
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Description
                            </p>
                            <p className="text-sm">{market.description}</p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Resolution Criteria
                            </p>
                            <p className="text-sm">
                              {market.resolution_criteria}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Close Date
                            </p>
                            <p className="text-sm">
                              {formatDate(market.close_at)}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Categories
                            </p>
                            <p className="text-sm">
                              {marketTopics(market.categories).join(", ") ||
                                "None"}
                            </p>
                          </div>
                          {reviewNotes && (
                            <div className="md:col-span-2">
                              <p className="text-xs font-medium text-muted-foreground">
                                Reviewer Comment
                              </p>
                              <p className="text-sm">{reviewNotes}</p>
                            </div>
                          )}
                          {market.link && (
                            <div className="md:col-span-2">
                              <p className="text-xs font-medium text-muted-foreground">
                                Link
                              </p>
                              <p className="text-sm break-all">{market.link}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {proposedMarkets.length > 3 && (
            <div className="pt-0.5">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-0 text-xs"
                onClick={() => setShowAllProposed((prev) => !prev)}
              >
                {showAllProposed ? "Show less" : "Show all"}
              </Button>
            </div>
          )}
        </section>
      )}

      <TransactionHistory
        userId={user.id}
        // An older API sends no title with each transaction.
        marketTitles={
          new Map(positions?.map(({ marketId, title }) => [marketId, title]))
        }
      />
    </div>
  );
}

function StatCard({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[110px] flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

/** This week's points (net profit) and rank, from the public points board. */
function WeeklyPointsCard({ userId }: { userId: string }) {
  const { data, isPending } = useQuery(pointsLeaderboardQuery("weekly", null));
  const mine = data ? findMyStanding(data, userId) : null;
  const points = mine?.entry.points ?? 0;
  return (
    <StatCard label="Points this week">
      <p className="flex items-baseline gap-1.5">
        <span
          className={cn(
            "text-2xl leading-8 font-extrabold tracking-[-0.02em] tabular-nums",
            pointsTone(points),
          )}
        >
          {isPending ? "…" : formatPoints(points)}
        </span>
        <span className="text-sm font-bold text-muted-foreground">pts</span>
      </p>
      {isPending ? null : !data ? (
        <p className="text-xs text-muted-foreground">
          Rankings are unavailable.
        </p>
      ) : mine ? (
        <Link
          href="/leaderboard"
          className="text-xs font-semibold text-brand-accent hover:underline"
        >
          #{mine.entry.rank} on the leaderboard →
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground">
          No resolved calls yet this week.
        </p>
      )}
    </StatCard>
  );
}
