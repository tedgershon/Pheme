"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  disputeEligibilityQuery,
  disputeVoteTallyQuery,
} from "./query/queries/markets";

export function useDisputeVoting(
  marketId: string,
  enabled: boolean,
  isDemo: boolean,
) {
  const {
    data: tally,
    isPending,
    isFetching,
    refetch,
  } = useQuery({
    ...disputeVoteTallyQuery(marketId),
    enabled,
  });
  const { data: eligibility, isPending: eligibilityPending } = useQuery({
    ...disputeEligibilityQuery(marketId),
    enabled: enabled && !isDemo,
  });

  // Votes are final. If eligibility saw a vote that the tally missed,
  // withhold those older counts until a fresh snapshot includes the vote.
  const vote = isDemo ? null : (tally?.vote ?? eligibility?.vote ?? null);
  const outdated = enabled && vote !== null && tally?.vote === null;
  useEffect(() => {
    if (outdated) void refetch();
  }, [outdated, refetch]);

  return {
    tally: outdated ? undefined : tally,
    tallyPending: isPending || (outdated && isFetching),
    vote,
    eligibility,
    eligibilityPending,
    canVote: !isDemo && !vote && !isPending && !!eligibility?.can_vote,
  };
}
