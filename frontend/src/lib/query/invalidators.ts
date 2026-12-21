import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { useUiStore } from "../stores/uiStore";
import { queryKeys } from "./keys";
import { endCacheWrites, type WriteLane, writesWaiting } from "./optimistic";

/**
 * Named invalidation helpers. The **only** place post-mutation invalidation
 * lists are defined. Mutation hooks call these from `onSettled` — no inline
 * `invalidateQueries` in mutation files.
 *
 * Adding a new query domain to the set that refreshes after some action?
 * Change it here, and every mutation that calls the helper picks it up.
 */

/**
 * The account refetch after a write in `lane`. While a later request in the
 * lane is still waiting, the refetch could land before the server runs it and
 * end that write's change; the last write's own refetch covers both.
 */
const invalidateAccount = (qc: QueryClient, lane: WriteLane) =>
  writesWaiting(qc, lane)
    ? Promise.resolve()
    : qc.invalidateQueries({ queryKey: queryKeys.me });

/**
 * Invalidates `queryKey` after cancelling its requests in flight. A request
 * already on its way may have read the data before the change; without the
 * cancel, a page's first request would be reused and its answer kept as fresh.
 */
const refetchAfterChange = async (qc: QueryClient, queryKey: QueryKey) => {
  await qc.cancelQueries({ queryKey });
  await qc.invalidateQueries({ queryKey });
};

export const invalidateAfterBet = (qc: QueryClient, marketId: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.markets.detail(marketId) }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.all }),
    invalidateAccount(qc, "wallet"),
    qc.invalidateQueries({ queryKey: queryKeys.bets.forMarket(marketId) }),
  ]);

export const invalidateAfterResolution = (qc: QueryClient, marketId: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.detail(marketId) }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.resolutions }),
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.all }),
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.transactions() }),
    qc.invalidateQueries({ queryKey: queryKeys.me }),
  ]);

export const invalidateAfterDispute = (qc: QueryClient, marketId: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.markets.detail(marketId) }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.resolutions }),
    qc.invalidateQueries({ queryKey: queryKeys.disputes.detail(marketId) }),
    qc.invalidateQueries({
      queryKey: queryKeys.disputes.submissions(marketId),
    }),
    // Admins see every concern grouped under the market's case.
    qc.invalidateQueries({ queryKey: queryKeys.admin.disputeCases }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.reviewQueue }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
  ]);

export const invalidateAfterDisputeVote = (qc: QueryClient, marketId: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.disputes.votes(marketId) }),
    qc.invalidateQueries({
      queryKey: queryKeys.disputes.eligibility(marketId),
    }),
  ]);

export const invalidateAfterCommunityVote = (
  qc: QueryClient,
  marketId: string,
) => qc.invalidateQueries({ queryKey: queryKeys.communityVotes(marketId) });

export const invalidateAfterClaim = (qc: QueryClient) =>
  Promise.all([
    invalidateAccount(qc, "wallet"),
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.transactions() }),
  ]);

export const invalidateAfterProfileUpdate = (qc: QueryClient) =>
  Promise.all([
    invalidateAccount(qc, "profile"),
    qc.invalidateQueries({ queryKey: queryKeys.leaderboardAll }),
  ]);

export const invalidateAfterMarketCreate = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.proposedMarkets }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.review }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
  ]);

// A decided proposal's review request leaves the reviewer's notifications.
export const invalidateAfterAdminReview = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.proposedMarkets }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.review }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.notifications.unreadCount }),
    qc.invalidateQueries({ queryKey: queryKeys.notifications.list() }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
  ]);

// A backroll deletes the bets after its cutoff and refunds them as payouts,
// and can close the market. The submitting admin may be one of the bettors, so
// their balance, positions, ledger and badge progress (bet count, largest bet,
// balance) move with the market's pools, bet list and status. The rankings
// the app shows count only resolved markets, which cannot be backrolled, so
// they stay cached. The confirmation closes before the backroll is answered,
// so a page opened meanwhile can have read the data before the refund.
export const invalidateAfterBackroll = (qc: QueryClient, marketId: string) =>
  Promise.all([
    writesWaiting(qc, "wallet")
      ? Promise.resolve()
      : refetchAfterChange(qc, queryKeys.me),
    ...[
      queryKeys.markets.detail(marketId),
      queryKeys.markets.all,
      queryKeys.bets.forMarket(marketId),
      queryKeys.portfolio.all,
      queryKeys.rewards,
      queryKeys.admin.stats,
      queryKeys.admin.dashboard,
      // A closed market leaves the review and dispute queues.
      queryKeys.admin.reviewQueue,
      queryKeys.admin.disputeCases,
    ].map((queryKey) => refetchAfterChange(qc, queryKey)),
  ]);

// Settlement moves wallets, positions and rankings, not just the queue row.
export const invalidateAfterAdminResolution = (
  qc: QueryClient,
  marketId: string,
) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.admin.reviewQueue }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.disputeCases }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.stats }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.detail(marketId) }),
    qc.invalidateQueries({ queryKey: queryKeys.markets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.portfolio.all }),
    qc.invalidateQueries({ queryKey: queryKeys.me }),
    qc.invalidateQueries({ queryKey: queryKeys.leaderboardAll }),
  ]);

export const invalidateAfterUserRoleUpdate = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.admin.usersAll }),
    qc.invalidateQueries({ queryKey: queryKeys.admin.dashboard }),
  ]);

export const invalidateAfterNotificationsRead = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.notifications.unreadCount }),
    qc.invalidateQueries({ queryKey: queryKeys.notifications.list() }),
  ]);

export const invalidateAfterBadgeCheck = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.rewards }),
    qc.invalidateQueries({ queryKey: queryKeys.leaderboardAll }),
  ]);

// Market details/review results and portfolio data can contain private content.
// Reset cancels old requests, clears data and refetches mounted observers with
// the new session; invalidation alone would keep the previous account's data.
// It also ends an admin role preview so a different account never inherits
// one, and ends every pending mutation's cache write, so a request from the
// previous session that finishes later writes nothing into the new one.
// Toggling the preview is not a session change and must not call this.
export const resetAfterSessionChange = (qc: QueryClient) => {
  useUiStore.getState().clearRolePreview();
  endCacheWrites(qc);
  return qc.resetQueries();
};
