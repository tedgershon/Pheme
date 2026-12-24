"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Timer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { Confirmation } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { parseApiError } from "@/lib/api";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import type { BetSide, Market } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  DisputeConcernForm,
  PublicDisputeSubmissions,
} from "./dispute-concern-form";
import {
  useCastCommunityVote,
  useCastDisputeVote,
  useDisputeMarket,
  useResolveMarket,
  useStartCommunityResolution,
} from "./mutations";
import { communityVoteTallyQuery, disputeSubmissionsQuery } from "./queries";
import { DEADLINE_LABEL, isProposer } from "./resolution-stage";
import { useDisputeVoting } from "./use-dispute-voting";
import type { useMarketResolution } from "./use-market-resolution";

export function ResolutionControls({
  marketId,
  market,
  resolution,
  voterRewardPool,
  onError,
  onSuccess,
  onConfirmRequest,
}: {
  marketId: string;
  market: Market;
  resolution: ReturnType<typeof useMarketResolution>;
  voterRewardPool: number;
  onError: (message: string | null) => void;
  onSuccess: (message: string | null) => void;
  onConfirmRequest: (confirmation: Confirmation) => void;
}) {
  const { user } = useMe();
  const { isDemo } = useSession();
  const { stage, countdown, disputePending, votingEndsAt, communityCountdown } =
    resolution;
  const isCommunityResolutionMode = stage?.kind === "community";
  const isDisputed = stage?.kind === "disputed";

  const dispute = useDisputeVoting(
    marketId,
    market.status === "disputed",
    isDemo,
  );
  const { data: disputeSubmissions, isPending: submissionsPending } = useQuery({
    ...disputeSubmissionsQuery(marketId),
    enabled: market.status === "disputed",
  });
  const { data: communityTally, isPending: communityTallyPending } = useQuery({
    ...communityVoteTallyQuery(marketId),
    enabled: isCommunityResolutionMode && !!stage?.deadline,
  });

  const resolveMut = useResolveMarket();
  const disputeMut = useDisputeMarket();
  const castDisputeMut = useCastDisputeVote();
  const castCommunityMut = useCastCommunityVote();
  const startCommunityMut = useStartCommunityResolution();

  const [disputeExplanation, setDisputeExplanation] = useState("");
  const [communityError, setCommunityError] = useState<string | null>(null);

  const userCommunityVote = communityTally?.vote ?? null;
  const isCreator = user.id === market.creator_id;
  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const isMarketProposer = isProposer(market, user.id);
  const hasSubmittedConcern = disputeSubmissions?.has_submitted ?? false;
  const votingClosed = isDisputed && countdown?.expired;
  // stays false (buttons disabled) until eligibility loads, so nobody sees a
  // button flash enabled and then disable
  const canVoteInDispute =
    !isCreator && Boolean(votingEndsAt) && !votingClosed && dispute.canVote;
  const disputeVoteNote = isCreator
    ? "You created this market, so you cannot vote on its dispute."
    : user.id === market.admin_proposer_id
      ? "You proposed this outcome, so you cannot vote on its dispute."
      : dispute.eligibility?.is_bettor
        ? "You bet on this market, so you cannot vote on its dispute."
        : dispute.vote
          ? `You voted ${dispute.vote}.`
          : votingClosed
            ? "Voting has ended."
            : !votingEndsAt || !dispute.eligibility || dispute.tallyPending
              ? disputePending ||
                dispute.eligibilityPending ||
                dispute.tallyPending
                ? "Checking voting eligibility..."
                : "Voting eligibility is unavailable."
              : "Cast your vote on the final outcome.";
  const disputeDeadline =
    stage?.kind === "proposal" && stage.deadline && countdown
      ? new Date(stage.deadline)
      : null;
  const isCreatorDecisionFlow = stage?.kind === "proposal";
  const bettingClosedMessage =
    market.status === "admin_review"
      ? "This market is awaiting a final decision from an admin and no longer accepting bets."
      : market.status === "resolved"
        ? "This market has been resolved."
        : isCommunityResolutionMode
          ? "This market is pending review from community voters and no longer accepting bets."
          : market.admin_proposer_id
            ? "Betting is closed."
            : "This market is pending review from the market creator and no longer accepting bets.";
  const resolutionWindowExpired = communityCountdown?.expired ?? false;

  async function handleCommunityVote(side: BetSide) {
    if (
      !communityTally ||
      isDemo ||
      isCreator ||
      userCommunityVote ||
      resolutionWindowExpired
    )
      return;
    setCommunityError(null);
    try {
      await castCommunityMut.mutateAsync({ marketId: market.id, vote: side });
    } catch (err) {
      setCommunityError(parseApiError(err, "Failed to cast vote.").message);
    }
  }

  async function executeResolve(outcome: BetSide) {
    onError(null);
    onSuccess(null);
    try {
      await resolveMut.mutateAsync({ marketId: market.id, outcome });
      onSuccess(
        `Resolution proposed as ${outcome}. Users will be able to dispute this resolution.`,
      );
    } catch (err) {
      onError(parseApiError(err, "Failed to resolve market.").message);
    }
  }

  async function executeStartCommunityResolution() {
    onError(null);
    onSuccess(null);
    try {
      await startCommunityMut.mutateAsync(market.id);
      onSuccess(
        "Community resolution started. Voting is now open for 24 hours.",
      );
    } catch (err) {
      onError(
        parseApiError(err, "Failed to start community resolution.").message,
      );
    }
  }

  function requestResolve(outcome: BetSide) {
    onConfirmRequest({
      title: `Confirm ${outcome} Resolution`,
      message:
        `Are you sure you want to propose ${outcome} as the resolution? ` +
        "Users will be able to dispute this resolution.",
      confirmLabel: `Propose ${outcome}`,
      onConfirm: () => executeResolve(outcome),
    });
  }

  function requestStartCommunityResolution() {
    onConfirmRequest({
      title: "Start Community Resolution",
      message: "Start 24-hour community resolution voting for this market?",
      confirmLabel: "Start Community Resolution",
      onConfirm: executeStartCommunityResolution,
    });
  }

  async function handleDispute() {
    const concernDeadline = isDisputed ? votingEndsAt : disputeDeadline;
    if (
      isDemo ||
      isMarketProposer ||
      !concernDeadline ||
      concernDeadline.getTime() <= Date.now() ||
      (isDisputed && (!disputeSubmissions || hasSubmittedConcern))
    )
      return;
    const explanation = disputeExplanation.trim();
    if (!explanation) {
      onError("Please add a short explanation of your concern.");
      return;
    }
    onError(null);
    onSuccess(null);
    try {
      const res = await disputeMut.mutateAsync({
        marketId: market.id,
        explanation,
      });
      setDisputeExplanation("");
      onSuccess(
        res.opened_case
          ? "Dispute submitted. Voting is now open."
          : "Concern submitted. It was added to this market's dispute.",
      );
    } catch (err) {
      onError(parseApiError(err, "Failed to dispute market.").message);
    }
  }

  async function handleVote(outcome: BetSide) {
    onError(null);
    onSuccess(null);
    if (!canVoteInDispute) return;
    try {
      await castDisputeMut.mutateAsync({ marketId: market.id, vote: outcome });
      onSuccess(`Voted ${outcome}.`);
    } catch (err) {
      onError(parseApiError(err, "Failed to submit vote.").message);
    }
  }

  const voting = castDisputeMut.isPending;
  const resolving = resolveMut.isPending;
  const disputing = disputeMut.isPending;
  const communityVoting = castCommunityMut.isPending;
  const startingCommunityResolution = startCommunityMut.isPending;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{bettingClosedMessage}</p>

      {market.admin_proposer_id && (
        <section className="space-y-1 text-sm">
          <h3 className="font-semibold">
            Admin proposal · {market.proposed_outcome}
          </h3>
          <p>Proposed by {market.admin_proposer_name}</p>
          <p className="whitespace-pre-wrap break-words">
            {market.proposal_evidence}
          </p>
        </section>
      )}
      {market.status === "admin_review" &&
        isAdmin &&
        user.id !== market.admin_proposer_id && (
          <Link
            href={`/admin/resolve#resolve-${market.id}`}
            className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            <AlertTriangle className="size-4" />
            Make the final call in Resolve Markets
          </Link>
        )}

      {communityCountdown && (
        <div className="space-y-3 mt-4 pt-4 border-t">
          <p className="text-sm font-medium">Community Resolution</p>

          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Creator&apos;s Call:</span>
            {market.proposed_outcome ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold",
                  market.proposed_outcome === "YES"
                    ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400"
                    : "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
                )}
              >
                {market.proposed_outcome}
              </span>
            ) : (
              <span className="italic text-muted-foreground">Undecided</span>
            )}
          </div>

          <div className="flex items-center gap-2 text-sm">
            <Timer className="size-4 text-muted-foreground" />
            <span
              className={cn(
                "font-medium",
                communityCountdown.urgent && "text-danger",
              )}
            >
              {resolutionWindowExpired
                ? "Expired"
                : `${DEADLINE_LABEL.community} in ${communityCountdown.text}`}
            </span>
          </div>

          {communityTally ? (
            <>
              <div className="flex items-center justify-between text-xs">
                <span>YES votes: {communityTally.yes}</span>
                <span>NO votes: {communityTally.no}</span>
              </div>

              <p className="text-xs text-muted-foreground">
                Earn ~
                {communityTally.yes + communityTally.no > 0
                  ? Math.round(
                      voterRewardPool /
                        (communityTally.yes + communityTally.no),
                    ).toLocaleString()
                  : voterRewardPool.toLocaleString()}{" "}
                Tartan Coins for voting correctly
              </p>
            </>
          ) : (
            <output className="text-xs text-muted-foreground">
              {communityTallyPending
                ? "Loading community votes..."
                : "Community votes are unavailable."}
            </output>
          )}

          {isDemo ? (
            resolutionWindowExpired ? (
              <p className="text-xs italic text-muted-foreground">
                Resolution window has expired
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Sign in with your CMU email address to vote.
              </p>
            )
          ) : isCreator ? (
            <p className="text-xs italic text-muted-foreground">
              As the market creator, you propose a resolution via the Creator
              Resolution section below.
            </p>
          ) : userCommunityVote ? (
            <p className="text-xs font-medium text-muted-foreground">
              You voted {userCommunityVote}
            </p>
          ) : resolutionWindowExpired ? (
            <p className="text-xs italic text-muted-foreground">
              Resolution window has expired
            </p>
          ) : (
            <div className="space-y-2">
              {communityError && (
                <p role="alert" className="text-xs font-medium text-danger">
                  {communityError}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  className="h-12 text-sm bg-success text-success-foreground [box-shadow:0_4px_0_color-mix(in_oklch,var(--color-success)_70%,black)] active:[box-shadow:0_2px_0_color-mix(in_oklch,var(--color-success)_70%,black)] hover:bg-success/90"
                  onClick={() => handleCommunityVote("YES")}
                  disabled={communityVoting || !communityTally}
                >
                  Vote YES
                </Button>
                <Button
                  className="h-12 text-sm bg-danger text-danger-foreground [box-shadow:0_4px_0_color-mix(in_oklch,var(--color-danger)_70%,black)] active:[box-shadow:0_2px_0_color-mix(in_oklch,var(--color-danger)_70%,black)] hover:bg-danger/90"
                  onClick={() => handleCommunityVote("NO")}
                  disabled={communityVoting || !communityTally}
                >
                  Vote NO
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {market.status === "closed" && user.id === market.creator_id && (
        <div className="space-y-2 mt-4 pt-4 border-t">
          <p className="text-sm font-medium">Choose Resolution Path</p>
          <p className="text-xs text-muted-foreground">
            Propose an outcome now, or send this market to a 24-hour community
            vote.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className="h-10 text-success border-success hover:bg-success hover:text-success-foreground"
              onClick={() => requestResolve("YES")}
              disabled={resolving}
            >
              Resolve YES
            </Button>
            <Button
              variant="outline"
              className="h-10 text-danger border-danger hover:bg-danger hover:text-danger-foreground"
              onClick={() => requestResolve("NO")}
              disabled={resolving}
            >
              Resolve NO
            </Button>
          </div>
          <Button
            variant="outline"
            className="h-10 w-full border-blue-600 text-blue-600 hover:bg-blue-600 hover:text-white"
            onClick={requestStartCommunityResolution}
            disabled={startingCommunityResolution || resolving}
          >
            {startingCommunityResolution
              ? "Starting community resolution..."
              : "Start Community Resolution (24h)"}
          </Button>
        </div>
      )}

      {isCreatorDecisionFlow && (
        <div className="space-y-3 mt-4 pt-4 border-t">
          <p className="text-sm font-medium">Dispute Resolution</p>
          {countdown && !countdown.expired && (
            <div className="text-xs text-muted-foreground">
              Provide a short explanation if you want to dispute the proposed
              outcome.
            </div>
          )}
          {disputeDeadline && (
            <div className="text-xs text-muted-foreground">
              Dispute window ends on{" "}
              {disputeDeadline.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
              .
            </div>
          )}
          {countdown?.expired ? (
            <p className="text-xs italic text-muted-foreground">
              The window for concerns has closed.
            </p>
          ) : !countdown ? (
            <p className="text-xs text-muted-foreground">
              Concern deadline unavailable.
            </p>
          ) : isDemo ? (
            <p className="text-xs text-muted-foreground">
              Sign in with your CMU email address to dispute this outcome.
            </p>
          ) : isMarketProposer ? (
            <p className="text-xs italic text-muted-foreground">
              You proposed this outcome, so you cannot dispute it.
            </p>
          ) : (
            <DisputeConcernForm
              value={disputeExplanation}
              onChange={(value) => {
                setDisputeExplanation(value);
                onError(null);
                onSuccess(null);
              }}
              onSubmit={handleDispute}
              submitting={disputing}
              placeholder="Why are you disputing this outcome?"
              submitLabel="Submit Dispute"
            />
          )}
        </div>
      )}

      {isDisputed && (
        <div className="space-y-3 mt-4 pt-4 border-t">
          <p className="text-sm font-medium">Submitted Concerns</p>
          {disputeSubmissions ? (
            <PublicDisputeSubmissions
              items={disputeSubmissions.items}
              total={disputeSubmissions.total}
            />
          ) : (
            <output className="text-xs text-muted-foreground">
              {submissionsPending
                ? "Loading concerns..."
                : "Submitted concerns are unavailable."}
            </output>
          )}
          {isDemo ? (
            votingClosed ? null : (
              <p className="text-xs text-muted-foreground">
                Sign in with your CMU email address to submit a concern.
              </p>
            )
          ) : isMarketProposer ? (
            <p className="text-xs italic text-muted-foreground">
              You proposed this outcome, so you cannot add a concern.
            </p>
          ) : votingClosed ? (
            <p className="text-xs italic text-muted-foreground">
              The window for submitting concerns has closed.
            </p>
          ) : !disputeSubmissions || !votingEndsAt ? (
            <p className="text-xs text-muted-foreground">
              {disputePending || submissionsPending
                ? "Checking whether you can submit a concern..."
                : "Concern submission is unavailable."}
            </p>
          ) : hasSubmittedConcern ? (
            <p className="text-xs italic text-muted-foreground">
              You have already submitted a concern. It cannot be edited.
            </p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Anyone except the proposer, including bettors, can add one
                concern until voting ends
                {votingEndsAt
                  ? ` on ${votingEndsAt.toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}`
                  : ""}
                . Adding one does not extend voting.
              </p>
              <DisputeConcernForm
                value={disputeExplanation}
                onChange={(value) => {
                  setDisputeExplanation(value);
                  onError(null);
                  onSuccess(null);
                }}
                onSubmit={handleDispute}
                submitting={disputing}
                placeholder="What concern do you want admins and voters to see?"
                submitLabel="Submit Concern"
              />
            </>
          )}
        </div>
      )}

      {isDisputed && (
        <div className="space-y-3 mt-4 pt-4 border-t">
          <p className="text-sm font-medium">Dispute Vote</p>
          <div className="text-xs text-muted-foreground">
            {isDemo
              ? votingClosed
                ? "Voting has ended."
                : "Sign in with your CMU email address to vote."
              : disputeVoteNote}
          </div>
          {dispute.tally ? (
            <div className="flex items-center justify-between text-xs">
              <span>YES votes: {dispute.tally.yes}</span>
              <span>NO votes: {dispute.tally.no}</span>
            </div>
          ) : (
            <output className="text-xs text-muted-foreground">
              {dispute.tallyPending
                ? "Loading dispute votes..."
                : "Dispute votes are unavailable."}
            </output>
          )}
          {!isDemo && (
            <div className="grid grid-cols-2 gap-2">
              <Button
                className="h-12 text-sm bg-success text-success-foreground [box-shadow:0_4px_0_color-mix(in_oklch,var(--color-success)_70%,black)] active:[box-shadow:0_2px_0_color-mix(in_oklch,var(--color-success)_70%,black)] hover:bg-success/90"
                onClick={() => handleVote("YES")}
                disabled={voting || !canVoteInDispute}
              >
                Vote YES
              </Button>
              <Button
                className="h-12 text-sm bg-danger text-danger-foreground [box-shadow:0_4px_0_color-mix(in_oklch,var(--color-danger)_70%,black)] active:[box-shadow:0_2px_0_color-mix(in_oklch,var(--color-danger)_70%,black)] hover:bg-danger/90"
                onClick={() => handleVote("NO")}
                disabled={voting || !canVoteInDispute}
              >
                Vote NO
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
