"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useDailyClaimState } from "@/components/daily-claim-banner";
import { PositionStakes } from "@/components/position-stakes";
import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import { marketTopics } from "@/lib/constants";
import {
  CAP_REACHED_MESSAGE,
  DAILY_CLAIM_CAP,
  spendForFullClaimMessage,
} from "@/lib/daily-claim";
import { marketPath } from "@/lib/market-paths";
import { findMyStanding, formatPoints, pointsTone } from "@/lib/points";
import { summarizePositions } from "@/lib/portfolio-positions";
import { primaryName } from "@/lib/public-name";
import { useClaimDaily } from "@/lib/query/mutations/auth";
import { useMe } from "@/lib/query/queries/auth";
import { pointsLeaderboardQuery } from "@/lib/query/queries/leaderboard";
import { marketQuery, marketsQuery } from "@/lib/query/queries/markets";
import {
  portfolioQuery,
  proposedMarketsQuery,
  transactionsQuery,
} from "@/lib/query/queries/portfolio";
import type { Market, TransactionType } from "@/lib/types";
import { cn } from "@/lib/utils";

const TX_LABELS: Record<TransactionType, string> = {
  initial_grant: "Initial Grant",
  bet_placement: "Bet Placed",
  payout: "Payout",
  daily_claim: "Daily Claim",
  resolution_vote_reward: "Voter Reward",
  refund: "Refund",
};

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
  const { data: markets = [] } = useQuery(marketsQuery());
  const { data: bets, isPending: betsPending } = useQuery(portfolioQuery());
  const { data: transactions, isPending: txsPending } = useQuery(
    transactionsQuery(),
  );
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

  function getMarketById(id: string) {
    return markets.find((m) => m.id === id);
  }

  const positions = bets && summarizePositions(bets, user.id);
  // The market list is paginated. Look up older markets with option stakes by ID.
  const optionMarkets =
    positions?.filter(
      (position) =>
        [...position.stakes.values()].some((stake) => stake.optionId) &&
        !getMarketById(position.marketId)?.options,
    ) ?? [];
  const optionMarketDetails = useQueries({
    queries: optionMarkets.map((position) => marketQuery(position.marketId)),
  });
  const optionMarketsById = new Map(
    optionMarkets.map((position, index) => [
      position.marketId,
      optionMarketDetails[index].data,
    ]),
  );
  const userTxs = transactions
    ?.filter((t) => t.user_id === user.id)
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

  const activeBets = positions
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
              (betsPending ? "…" : "Unavailable")}
          </p>
          <p className="text-xs text-muted-foreground">
            {positions
              ? `Across ${positions.length} ${positions.length === 1 ? "position" : "positions"}`
              : betsPending
                ? "Loading positions..."
                : "Positions are unavailable."}
          </p>
        </StatCard>
        <WeeklyPointsCard userId={user.id} />
      </div>

      <section id="positions" className="space-y-3 scroll-mt-20">
        <h2 className="flex items-center gap-2 text-xl leading-7 font-bold tracking-[-0.025em]">
          Positions
          {positions && (
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs leading-4 font-semibold tracking-normal text-muted-foreground tabular-nums">
              {positions.length}
            </span>
          )}
        </h2>
        {!bets ? (
          <output className="block text-sm text-muted-foreground">
            {betsPending
              ? "Loading positions..."
              : "Positions are unavailable."}
          </output>
        ) : positions?.length === 0 ? (
          <p className="text-sm text-muted-foreground">No positions yet.</p>
        ) : (
          <div className="max-h-[420px] divide-y divide-border overflow-y-auto rounded-xl border border-border bg-card">
            {positions?.map((position) => {
              const market =
                optionMarketsById.get(position.marketId) ??
                getMarketById(position.marketId);
              return (
                <Link
                  key={position.marketId}
                  href={marketPath({
                    id: position.marketId,
                    slug: market?.slug ?? position.slug,
                  })}
                  className="block space-y-1 px-4 py-3 transition-colors hover:bg-muted/50"
                >
                  <p className="text-sm leading-snug font-medium">
                    {market?.title ??
                      position.title ??
                      "Market details unavailable"}
                  </p>
                  <PositionStakes
                    position={position}
                    market={market}
                    showProbability
                  />
                </Link>
              );
            })}
          </div>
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

      <section id="transactions" className="space-y-3 scroll-mt-20">
        <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
          Transaction History
        </h2>
        {!transactions ? (
          <output className="block text-sm text-muted-foreground">
            {txsPending
              ? "Loading transactions..."
              : "Transaction history is unavailable."}
          </output>
        ) : (
          userTxs?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No transactions yet.
            </p>
          )
        )}
        <Card size="sm" className="!gap-0 !py-0">
          <CardContent className="divide-y divide-border !p-0">
            {userTxs?.map((tx) => {
              const market = tx.market_id ? getMarketById(tx.market_id) : null;
              const isPositive = tx.amount > 0;

              return (
                <div
                  key={tx.id}
                  className="flex items-center justify-between px-4 py-2"
                >
                  <div>
                    <p className="text-sm font-medium">
                      {TX_LABELS[tx.transaction_type]}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {market?.title ??
                        (tx.market_id
                          ? "Market details unavailable"
                          : "Account")}
                      {" · "}
                      {new Date(tx.created_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })}
                    </p>
                  </div>
                  <span
                    className={`flex items-center gap-0.5 text-sm font-semibold ${isPositive ? "text-success" : "text-danger"}`}
                  >
                    {isPositive ? "+" : ""}
                    <TartanCoin size={14} />
                    {Math.abs(tx.amount).toLocaleString()}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </section>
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
