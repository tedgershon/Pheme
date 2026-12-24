import { useQuery } from "@tanstack/react-query";
import type { Market } from "@/lib/types";
import { disputeQuery } from "./queries";
import { resolutionStage } from "./resolution-stage";
import { useResolutionCountdown } from "./use-resolution-countdown";

export function useMarketResolution(
  marketId: string,
  market: Market | undefined,
  marketUpdatedAt: number,
) {
  const { data: disputeDetails, isPending: disputePending } = useQuery({
    ...disputeQuery(marketId),
    enabled: market?.status === "disputed",
  });
  // The dispute's own deadline is authoritative once it has loaded.
  const stage = market
    ? resolutionStage({
        ...market,
        voting_ends_at:
          disputeDetails?.voting_deadline ?? market.voting_ends_at,
      })
    : null;
  // Wake the detail page at close_at even if the server still reports "open".
  const deadline =
    market?.status === "open" ? market.close_at : stage?.deadline;
  const countdown = useResolutionCountdown(deadline, {
    showSeconds: stage?.kind === "community",
    // A server-prefetched market carries this timestamp through hydration.
    initialNow: marketUpdatedAt,
  });

  return {
    stage,
    countdown,
    disputePending,
    votingEndsAt:
      stage?.kind === "disputed" && stage.deadline && countdown
        ? new Date(stage.deadline)
        : null,
    communityCountdown: stage?.kind === "community" ? countdown : null,
  };
}
