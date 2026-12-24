// One reading of the resolution fields a market response carries, shared by
// Home, Resolutions and the market page. The timestamp columns alone
// cannot say which track a market is on: closing a market fills
// resolution_window_end as a legacy default, and a market with a proposal can
// still carry it. The status and proposed_outcome pick the track, and the
// track picks the deadline. See docs/MARKET_LIFECYCLE.md.

import type { Market } from "@/lib/types";

export type ResolutionStageKind =
  /** Closed, and nobody has proposed or started a vote. */
  | "awaiting_decision"
  /** A creator or admin proposal open to concerns until dispute_deadline. */
  | "proposal"
  /** Delegated community vote until resolution_window_end. */
  | "community"
  /** A proposal someone challenged: neutral vote until voting_ends_at. */
  | "disputed";

export interface ResolutionStage {
  kind: ResolutionStageKind;
  /** The moment this stage ends, or null when it has none (or none is known). */
  deadline: string | null;
  /** Who proposed the outcome, for the proposal and disputed stages. */
  proposer: "creator" | "admin" | null;
  /** Which vote tally the stage reads: community votes or dispute votes. */
  voteFeed: "community" | "dispute" | null;
  /** A vote can be cast here (once the deadline has not passed). */
  acceptsVotes: boolean;
  /** Only a community vote pays voters their share of 4% of the pool. */
  paysVoterReward: boolean;
}

type StageFields = Pick<
  Market,
  | "status"
  | "proposed_outcome"
  | "admin_proposer_id"
  | "dispute_deadline"
  | "resolution_window_end"
  | "voting_ends_at"
>;

/** The stage of a market in resolution, or null for any other status. */
export function resolutionStage(market: StageFields): ResolutionStage | null {
  const proposer = market.admin_proposer_id ? "admin" : "creator";
  switch (market.status) {
    case "closed":
      return {
        kind: "awaiting_decision",
        deadline: null,
        proposer: null,
        voteFeed: null,
        acceptsVotes: false,
        paysVoterReward: false,
      };
    case "pending_resolution":
      if (market.proposed_outcome) {
        return {
          kind: "proposal",
          deadline: market.dispute_deadline ?? null,
          proposer,
          voteFeed: null,
          acceptsVotes: false,
          paysVoterReward: false,
        };
      }
      return {
        kind: "community",
        deadline: market.resolution_window_end ?? null,
        proposer: null,
        voteFeed: "community",
        acceptsVotes: true,
        paysVoterReward: true,
      };
    case "disputed":
      return {
        kind: "disputed",
        deadline: market.voting_ends_at ?? null,
        proposer,
        voteFeed: "dispute",
        acceptsVotes: true,
        paysVoterReward: false,
      };
    default:
      return null;
  }
}

export function getVoterRewardPool(
  market: Pick<Market, "yes_pool_total" | "no_pool_total">,
): number {
  return Math.round((market.yes_pool_total + market.no_pool_total) * 0.04);
}

/** What the deadline of each stage means, for a countdown label. */
export const DEADLINE_LABEL: Record<ResolutionStageKind, string> = {
  awaiting_decision: "",
  proposal: "Concerns close",
  community: "Community vote ends",
  disputed: "Dispute vote ends",
};

/**
 * Whether the caller could file a concern against a proposal: everyone except
 * whoever made it. The server decides the rest (docs/AUTHZ_MATRIX.md); the
 * creator of an admin proposal is not its proposer, so the creator may file.
 */
export function isProposer(
  market: Pick<Market, "creator_id" | "admin_proposer_id">,
  userId: string,
) {
  return userId === (market.admin_proposer_id ?? market.creator_id);
}

/** h/m/s countdown to a deadline, or "Expired" once it has passed. */
export function formatCountdown(
  deadline: string | null | undefined,
  now: number = Date.now(),
): { text: string; urgent: boolean; expired: boolean } | null {
  if (!deadline) return null;
  const diff = Date.parse(deadline) - now;
  if (Number.isNaN(diff)) return null;
  if (diff <= 0) return { text: "Expired", urgent: false, expired: true };
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  const seconds = Math.floor((diff % 60_000) / 1_000);
  return {
    text:
      hours > 0
        ? `${hours}h ${minutes}m ${seconds}s`
        : `${minutes}m ${seconds}s`,
    urgent: hours < 1,
    expired: false,
  };
}
