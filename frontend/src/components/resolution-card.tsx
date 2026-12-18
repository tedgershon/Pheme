"use client";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { MarketTopicBadges } from "@/components/market-topic-badges";
import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { parseApiError } from "@/lib/api";
import { marketPath } from "@/lib/market-paths";
import {
  useCastCommunityVote,
  useCastDisputeVote,
} from "@/lib/query/mutations/markets";
import {
  communityVotesQuery,
  disputeEligibilityQuery,
  disputeVotesQuery,
} from "@/lib/query/queries/markets";
import {
  formatCountdown,
  isProposer,
  resolutionStage,
} from "@/lib/resolution-stage";
import type { Market } from "@/lib/types";
import { cn } from "@/lib/utils";

// Local countdown, pure UI state. The first value is computed during render so
// the card reads correctly before its first tick.
function useCountdown(targetDate: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!targetDate) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, [targetDate]);

  if (!targetDate) return { remaining: "—", urgent: false, expired: false };
  const { text, urgent, expired } = formatCountdown(targetDate, now);
  return { remaining: text, urgent, expired };
}

/**
 * A market in resolution, on the track its fields name (see
 * lib/resolution-stage.ts): a proposal open to concerns, a community vote, or
 * a dispute vote. Only the matching vote feed is requested.
 */
export function ResolutionCard({
  market,
  userId,
  isDemo,
}: {
  market: Market;
  userId: string;
  isDemo: boolean;
}) {
  const stage = resolutionStage(market);
  const kind = stage?.kind;
  const isProposal = kind === "proposal";
  const isDisputeMode = kind === "disputed";
  const isCommunityMode = kind === "community";
  const targetDate = stage?.deadline ?? null;
  const { remaining, urgent, expired: isExpired } = useCountdown(targetDate);

  // each card fetches its own votes via RQ, dedup + cache share if the
  // user opens the market detail page right after
  const { data: disputeVotes, isPending: disputeVotesPending } = useQuery({
    ...disputeVotesQuery(market.id),
    enabled: isDisputeMode,
  });
  const { data: communityVotes, isPending: communityVotesPending } = useQuery({
    ...communityVotesQuery(market.id),
    enabled: isCommunityMode,
  });

  const { data: eligibility, isPending: eligibilityPending } = useQuery({
    ...disputeEligibilityQuery(market.id),
    enabled: isDisputeMode && !isDemo,
  });
  const votesPending = isDisputeMode
    ? disputeVotesPending
    : communityVotesPending;
  const votes = isDisputeMode ? disputeVotes : communityVotes;
  const tally = votes?.reduce(
    (acc, v) => {
      if (v.selected_outcome === "YES") acc.yes += 1;
      else acc.no += 1;
      return acc;
    },
    { yes: 0, no: 0 },
  );
  const userVote =
    (isDisputeMode
      ? eligibility?.vote
      : votes?.find((v) => v.voter_id === userId)?.selected_outcome) ?? null;

  const disputeMut = useCastDisputeVote();
  const communityMut = useCastCommunityVote();
  const voting = disputeMut.isPending || communityMut.isPending;
  const [error, setError] = useState<string | null>(null);

  const isCreator = userId === market.creator_id;
  const totalPool = market.yes_pool_total + market.no_pool_total;
  const rewardPool = Math.round(totalPool * 0.04);

  async function handleVote(side: "YES" | "NO") {
    setError(null);
    try {
      if (isDisputeMode) {
        await disputeMut.mutateAsync({ marketId: market.id, vote: side });
      } else {
        await communityMut.mutateAsync({ marketId: market.id, vote: side });
      }
    } catch (err) {
      setError(parseApiError(err, "Failed to cast vote.").message);
    }
  }

  const totalVotes = tally ? tally.yes + tally.no : 0;
  const yesShare =
    tally && totalVotes ? Math.round((tally.yes / totalVotes) * 100) : 0;

  const deadlineText = !targetDate
    ? isProposal
      ? "Concern deadline unavailable"
      : "Voting deadline unavailable"
    : isExpired
      ? "Expired"
      : isProposal
        ? `Concerns close in ${remaining}`
        : `Resolves in ${remaining}`;

  return (
    <section
      data-stage={kind}
      className="flex flex-col gap-3 rounded-xl border border-black/[0.06] bg-card p-4 text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_12px_-2px_rgba(0,0,0,0.06)] dark:border-white/10"
    >
      <div className="space-y-2">
        <h2 className="text-base leading-snug font-bold">
          <Link href={marketPath(market)} className="hover:underline">
            {market.title}
          </Link>
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {isDisputeMode && <Badge variant="destructive">Under Dispute</Badge>}
          {isProposal && <Badge variant="outline">Open to concerns</Badge>}
          {isCommunityMode && <Badge variant="outline">Community vote</Badge>}
          <MarketTopicBadges categories={market.categories} max={2} />
        </div>
      </div>

      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        {market.admin_proposer_id ? "Admin proposal" : "Creator's Call:"}
        {market.proposed_outcome ? (
          <Badge
            variant="outline"
            className={cn(
              "font-semibold",
              market.proposed_outcome === "YES"
                ? "border-success/40 text-success"
                : "border-danger/40 text-danger",
            )}
          >
            {market.proposed_outcome}
          </Badge>
        ) : (
          <span>Undecided</span>
        )}
      </p>

      {!isProposal &&
        (tally ? (
          <div className="space-y-1.5">
            <p className="flex justify-between text-sm font-medium tabular-nums">
              <span className="text-success">
                Yes {totalVotes ? `${yesShare}%` : 0}
              </span>
              <span className="text-danger">
                No {totalVotes ? `${100 - yesShare}%` : 0}
              </span>
            </p>
            <div
              className="flex h-2 gap-1"
              role="img"
              aria-label={`${tally.yes} Yes votes, ${tally.no} No votes`}
            >
              {totalVotes ? (
                <>
                  <span
                    className="rounded-full bg-success transition-[flex-grow] duration-300 ease-out"
                    style={{ flexGrow: tally.yes || 0.0001 }}
                  />
                  <span
                    className="rounded-full bg-danger transition-[flex-grow] duration-300 ease-out"
                    style={{ flexGrow: tally.no || 0.0001 }}
                  />
                </>
              ) : (
                <span className="flex-1 rounded-full bg-muted" />
              )}
            </div>
          </div>
        ) : (
          <output className="block text-sm text-muted-foreground">
            {votesPending ? "Loading votes..." : "Vote totals are unavailable."}
          </output>
        ))}

      <p
        className={cn(
          "flex items-center gap-2 text-sm font-medium",
          urgent && "text-danger",
        )}
      >
        <Clock className="size-4 text-muted-foreground" />
        {deadlineText}
      </p>

      {stage?.paysVoterReward && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Voter reward
          <TartanCoin size={12} />
          <span className="font-medium">
            {rewardPool.toLocaleString()} (4% of pool)
          </span>
        </p>
      )}

      <div className="mt-auto">
        {isProposal ? (
          isDemo ? (
            <p className="text-xs text-muted-foreground">
              Sign in with your CMU email address to file a concern.
            </p>
          ) : isProposer(market, userId) ? (
            <p className="text-xs text-muted-foreground">
              You proposed this outcome, so you cannot file a concern.
            </p>
          ) : isExpired ? (
            <p className="text-xs text-muted-foreground">
              The window for concerns has closed.
            </p>
          ) : (
            <Link
              href={marketPath(market)}
              className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
            >
              Review and file a concern
            </Link>
          )
        ) : isCreator ? (
          <p className="text-xs text-muted-foreground">
            You are the creator of this market.
          </p>
        ) : userVote ? (
          <p className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2.5 text-[13px] font-medium text-success">
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
            You voted {userVote === "YES" ? "Yes" : "No"}. Results post when
            voting closes.
          </p>
        ) : isExpired ? (
          <p className="text-xs text-muted-foreground">
            Resolution window has expired.
          </p>
        ) : isDemo ? (
          <p className="text-xs text-muted-foreground">
            Sign in with your CMU email address to vote.
          </p>
        ) : !targetDate ||
          (isDisputeMode && !eligibility) ||
          (!isDisputeMode && !votes) ? (
          <p className="text-xs text-muted-foreground">
            {targetDate && (isDisputeMode ? eligibilityPending : votesPending)
              ? "Checking voting eligibility..."
              : "Voting eligibility is unavailable."}
          </p>
        ) : isDisputeMode && !eligibility?.can_vote ? (
          <p className="text-xs text-muted-foreground">
            You are not eligible to vote in this dispute.
          </p>
        ) : (
          <div className="space-y-2">
            {error && (
              <p role="alert" className="text-xs font-medium text-danger">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 pb-1">
              <Button
                className="h-11 bg-success text-sm text-background [box-shadow:0_4px_0_#123030] hover:bg-success/90 active:[box-shadow:0_2px_0_#123030]"
                onClick={() => handleVote("YES")}
                disabled={voting}
              >
                Vote Yes
              </Button>
              <Button
                className="h-11 bg-danger text-sm text-background [box-shadow:0_4px_0_#5e0b14] hover:bg-danger/90 active:[box-shadow:0_2px_0_#5e0b14]"
                onClick={() => handleVote("NO")}
                disabled={voting}
              >
                Vote No
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
