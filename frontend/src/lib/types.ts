// ---------------------------------------------------------------------------
// Domain types (mirror DATA_MODEL.md and backend response schemas)
// ---------------------------------------------------------------------------

export type MarketStatus =
  | "pending_review"
  | "open"
  | "closed"
  | "pending_resolution"
  | "disputed"
  | "admin_review"
  | "resolved"
  | "denied";
export type BetSide = "YES" | "NO";
// AMBIGUOUS is an admin-only outcome that refunds every stake.
export type ResolvedOutcome = BetSide | "AMBIGUOUS";

export type UserRole = "user" | "admin" | "super_admin";
export type EquippedBadgesMap = Record<string, string>;

/** The stored profile fields that GET /auth/me and a profile save both return. */
interface ProfileIdentity {
  id: string;
  /** Private: only the owner receives it (#160). */
  andrew_id: string;
  /** Public and unique: 3 to 20 lowercase letters and digits. */
  username: string;
  /** Optional public name; null when unset. */
  display_name: string | null;
  /** False until a new user confirms their username after first sign-in. */
  username_confirmed: boolean;
  created_at: string;
  role: UserRole;
  equipped_badges: EquippedBadgesMap;
  avatar_url: string | null;
}

/**
 * The account snapshot from GET /auth/me: the profile plus the wallet, today's
 * claim and the login streaks, all computed for that request. This is the
 * cached `queryKeys.me` entry; only a refetch of it may replace the entry.
 */
export interface UserProfile extends ProfileIdentity {
  tartan_coin_balance: number;
  claimed_today: boolean;
  claim_eligible: boolean;
  claim_amount: number;
  above_cap: boolean;
  /** Null means the streak was not looked up, never a streak of zero. */
  current_streak: number | null;
  longest_streak: number | null;
}

/**
 * What POST and PATCH /auth/profile return (#222): the stored profile only.
 * It has no wallet, claim or streak field, so it is not assignable to
 * `UserProfile` and cannot seed or replace the cached account snapshot.
 */
export type ProfileSaveResult = ProfileIdentity;

/**
 * What PATCH /auth/profile returns: the stored profile, and the photo the save
 * replaced (null when it left the photo as it was). Overlapping saves each
 * report the photo they replaced, so the caller deletes that file (#228).
 */
export type ProfileUpdateResult = ProfileSaveResult & {
  replaced_avatar_url: string | null;
};

export interface AdminStats {
  total_users: number;
  users_by_role: Record<string, number>;
  total_markets: number;
  markets_by_status: Record<string, number>;
  total_tartan_coins_traded: number;
  total_active_bets: number;
}

/** Activity filter on the admin dashboard; the leaderboard's periods. */
export type DashboardPeriod = "weekly" | "monthly" | "all_time";

/** `GET /api/admin/dashboard/activity`: totals aggregated over every row. */
export interface DashboardActivity {
  period: DashboardPeriod;
  /** Eastern start of the week (Monday) or month; null for all time. */
  period_start: string | null;
  generated_at: string;
  users: { total: number; users: number; admins: number };
  /** `total` and `open_now` are current; `closed_in_period` uses the period. */
  markets: { total: number; open_now: number; closed_in_period: number };
  /** Bets placed in the period; `active` + `past` = `total`. */
  bets: { total: number; active: number; past: number; bettors: number };
  tartan_coins_traded: number;
}

export interface QueueAge {
  count: number;
  /** When the longest wait started; null for an empty queue. */
  oldest_at: string | null;
}

/** `GET /api/admin/dashboard/queues`: current counts, not filtered by period. */
export interface MarketQueues {
  generated_at: string;
  awaiting_approval: QueueAge;
  disputes_to_monitor: { count: number; next_deadline_at: string | null };
  awaiting_resolution: QueueAge;
  awaiting_creator: QueueAge;
  creator_follow_up: QueueAge;
  /** The next deadline that can move a market between queues. */
  next_change_at: string | null;
}

export interface DirectoryUser {
  id: string;
  andrew_id: string;
  username: string | null;
  display_name: string | null;
  role: string;
  created_at: string;
}

/** One batch of GET /api/admin/users, ordered by Andrew ID ignoring case. */
export interface UserDirectoryPage {
  users: DirectoryUser[];
  /** The last Andrew ID of this batch, to pass as `after`; null at the end. */
  next_cursor: string | null;
}

export interface MarketOption {
  id: string;
  market_id: string;
  label: string;
  pool_total: number;
  sort_order: number;
  is_winner: boolean | null;
  created_at: string;
}

export interface Market {
  id: string;
  /** Unique and fixed at creation; the market's page is /markets/<slug>. */
  slug: string;
  title: string;
  description: string;

  creator_id: string;
  created_at: string;
  close_at: string;

  status: MarketStatus;

  resolution_criteria: string;
  yes_pool_total: number;
  no_pool_total: number;

  official_source?: string | null;
  yes_criteria?: string | null;
  no_criteria?: string | null;
  ambiguity_criteria?: string | null;
  proposed_outcome?: BetSide | null;
  admin_proposer_id?: string | null;
  admin_proposer_name?: string | null;
  proposal_evidence?: string | null;
  proposed_at?: string | null;
  dispute_deadline?: string | null;
  resolved_outcome: ResolvedOutcome | null;
  resolved_at: string | null;
  disputed_at?: string | null;
  disputed_by?: string | null;
  voting_ends_at?: string | null;
  categories: string[];
  link?: string | null;
  reviewed_by?: string | null;
  review_date?: string | null;
  review_notes?: string | null;
  resolution_window_end?: string | null;
  /** Set by the market's one successful admin backroll. */
  backrolled_at?: string | null;
  backroll_cutoff_at?: string | null;
  backroll_bets_cancelled?: number | null;
  backroll_total_refunded?: number | null;
  market_type: "binary" | "multichoice";
  multichoice_type: "exclusive" | "non_exclusive" | null;
  options?: MarketOption[] | null;
}

export interface Bet {
  id: string;
  user_id: string;
  market_id: string;

  side: BetSide | null;
  option_id?: string | null;
  amount: number;
  created_at: string;
  /** The market's slug; only portfolio responses carry it. */
  market_slug?: string | null;
  market_title?: string | null;
  market_status?: MarketStatus | null;
  /** Null when the market cannot be read; absent from an older API. */
  market?: PositionMarket | null;
}

/** The market fields a position is named, filtered and sorted by. */
export type PositionMarket = Pick<
  Market,
  | "id"
  | "slug"
  | "title"
  | "status"
  | "created_at"
  | "close_at"
  | "categories"
  | "market_type"
  | "yes_pool_total"
  | "no_pool_total"
  | "options"
>;

export type TransactionType =
  | "initial_grant"
  | "bet_placement"
  | "payout"
  | "daily_claim"
  | "resolution_vote_reward"
  | "refund";

/** The groups Transaction History filters by; `other` is every type left over. */
export type TransactionCategory = "claims" | "markets" | "resolutions";

export interface Transaction {
  id: string;
  user_id: string;
  market_id: string | null;
  market_title?: string | null;
  transaction_type: TransactionType;
  amount: number;
  created_at: string;
}

/**
 * A person on a public ranking. Rows carry no Andrew ID (#160): other users see
 * the username and the optional display name. Use `id` as the row key.
 */
export interface LeaderboardProfile {
  id: string;
  username: string;
  display_name: string | null;
  equipped_badges: EquippedBadgesMap;
  avatar_url: string | null;
}

/** A profile on a points, climbers or win-streak board. */
export interface RankedProfile extends LeaderboardProfile {
  /**
   * Badge definition IDs to show beside the name, in track order: the equipped
   * selection, or with none, the highest tier earned on each track.
   */
  display_badges?: string[];
}

export interface LeaderboardEntry extends LeaderboardProfile {
  tartan_coin_balance: number;
  gain: number;
}

export type RankingPeriod = "daily" | "weekly" | "monthly" | "all_time";
export type ClimberPeriod = Exclude<RankingPeriod, "all_time">;
export interface ClimberEntry extends RankedProfile {
  starting_rank: number;
  current_rank: number;
  places_gained: number;
}

export interface PointsEntry extends RankedProfile {
  rank: number;
  points: number;
}

export interface WinStreakEntry extends RankedProfile {
  rank: number;
  current_streak: number;
  longest_streak: number;
}

export interface WeeklyLeaderboardEntry {
  id: string;
  username: string;
  display_name: string | null;
  tartan_coin_balance: number;
  gains: number;
}

export interface WeeklyLeaderboardResponse {
  period: "7d" | "30d" | "all_time";
  entries: WeeklyLeaderboardEntry[];
}

// ---------------------------------------------------------------------------
// Request types (match backend Pydantic request schemas)
// ---------------------------------------------------------------------------

export interface CreateMarketRequest {
  title: string;
  description: string;
  close_at: string;
  close_timezone?: string;
  resolution_criteria: string;
  categories?: string[];
  official_source?: string;
  yes_criteria?: string;
  no_criteria?: string;
  ambiguity_criteria?: string;
  link?: string;
  market_type: "binary";
}

export interface ReviewMarketRequest {
  action: "approve" | "deny";
  notes?: string | null;
  title?: string | null;
  description?: string | null;
  resolution_criteria?: string | null;
  close_at?: string | null;
  categories?: string[];
  link?: string | null;
}

/** What approving a proposed market returns: a summary, not the market. */
export interface ReviewApprovalResponse {
  market_id: string;
  /** `"open"` in practice. */
  status: MarketStatus;
  reviewed_by: string;
}

/**
 * The `markets` row a denial returns, as the only element of an array. It is
 * the table row, not a `Market`: no options, no dispute timestamps, and the
 * table's bookkeeping columns.
 */
export interface ReviewedMarket {
  id: string;
  slug: string;
  title: string;
  description: string;
  creator_id: string;
  created_at: string;
  close_at: string;
  /** `"denied"` in practice. */
  status: MarketStatus;
  resolution_criteria: string;
  yes_pool_total: number;
  no_pool_total: number;
  /** The first of `categories`. */
  category: string | null;
  categories: string[];
  resolved_outcome: ResolvedOutcome | null;
  resolved_at: string | null;
  resolved_automatically: boolean;
  resolution_reminder_sent_at: string | null;
  official_source: string | null;
  yes_criteria: string | null;
  no_criteria: string | null;
  ambiguity_criteria: string | null;
  proposed_outcome: BetSide | null;
  proposed_at: string | null;
  admin_proposer_id: string | null;
  admin_proposer_name: string | null;
  proposal_evidence: string | null;
  dispute_deadline: string | null;
  reviewed_by: string;
  review_date: string;
  review_notes: string;
  link: string | null;
  market_type: "binary" | "multichoice";
  multichoice_type: "exclusive" | "non_exclusive" | null;
  resolution_window_end: string | null;
  backrolled_at: string | null;
  backrolled_by: string | null;
  backroll_cutoff_at: string | null;
  backroll_bets_cancelled: number | null;
  backroll_total_refunded: number | null;
}

/** An approval answers with the summary, a denial with the denied market in an array. */
export type ReviewMarketResponse = ReviewApprovalResponse | ReviewedMarket[];

export interface ResolveMarketRequest {
  outcome: BetSide;
}

export interface AdminResolveMarketRequest {
  outcome: ResolvedOutcome;
}

export interface AdminResolveMarketResponse {
  market_id: string;
  status: MarketStatus;
  outcome: ResolvedOutcome;
  refunded_total?: number;
  refunded_users?: number;
}

export interface AdminReviewPerson {
  andrew_id: string | null;
  display_name: string | null;
}

export interface VoteTally {
  yes: number;
  no: number;
}

export type BettorContext = "none" | "active" | "refunded";

export interface AdminDisputeSubmission {
  id: string;
  explanation: string;
  created_at: string;
  submitter: AdminReviewPerson;
  bettor_context: BettorContext;
}

export interface AdminDisputeCase {
  dispute_id: string;
  opened_at: string;
  voting_deadline: string;
  market: Market;
  creator: AdminReviewPerson | null;
  submission_count: number;
  submissions: AdminDisputeSubmission[];
  dispute_votes: VoteTally;
  bettor_count: number;
}

export interface AdminDisputeCasePage {
  items: AdminDisputeCase[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminReviewItem {
  market: Market;
  creator: AdminReviewPerson | null;
  escalation: "dispute" | "community";
  dispute: {
    id: string;
    voting_deadline: string;
    created_at: string;
    submission_count: number;
    submissions: AdminDisputeSubmission[];
  } | null;
  dispute_votes: VoteTally;
  community_votes: VoteTally;
  bettor_count: number;
}

export interface FileDisputeRequest {
  explanation: string;
}

export interface CastVoteRequest {
  vote: BetSide;
}

export interface PlaceBetRequest {
  side: BetSide;
  amount: number;
}

export interface BackrollRequest {
  cutoff_date: string;
  close_market: boolean;
}

export interface BackrollResponse {
  market_id: string;
  bets_cancelled: number;
  total_refunded: number;
  new_close_at: string;
  backrolled_at: string;
  status: MarketStatus;
}

/** First sign-in setup: confirm or change the suggested username. */
export interface CreateProfileRequest {
  username: string;
  display_name?: string | null;
}

// ---------------------------------------------------------------------------
// Response types (when they differ from the domain types above)
// ---------------------------------------------------------------------------

export interface PlaceBetResponse {
  bet_id: string;
  new_balance: number;
}

export interface ResolveMarketResponse {
  market_id: string;
  status: MarketStatus;
  proposed_outcome?: BetSide;
  dispute_deadline?: string | null;
  outcome?: BetSide;
}

export interface ClaimDailyResponse {
  new_balance: number;
  claimed_amount: number;
  claimed_at: string;
}

export interface DisputeResponse {
  id: string;
  market_id: string;
  voting_deadline: string;
  resolved_by_admin: boolean;
  created_at: string;
}

/** A concern filed under a market's single dispute case. */
export interface DisputeSubmissionResponse {
  id: string;
  dispute_id: string;
  market_id: string;
  submitter_id: string;
  explanation: string;
  voting_deadline: string;
  /** True when this submission opened the case (market became disputed). */
  opened_case: boolean;
  created_at: string;
}

/** Public view: explanations are visible, submitters are anonymous. */
export interface PublicDisputeSubmission {
  id: string;
  explanation: string;
  created_at: string;
  is_mine: boolean;
}

export interface DisputeSubmissionList {
  total: number;
  has_submitted: boolean;
  items: PublicDisputeSubmission[];
}

/** The signed-in caller's own standing; display only, the vote RPC is the gate. */
export interface DisputeEligibility {
  is_creator: boolean;
  /** Active or refunded bettor. */
  is_bettor: boolean;
  vote: "YES" | "NO" | null;
  /** Ignores the voting deadline. */
  can_vote: boolean;
}

/** The vote just recorded by POST /dispute/vote, which returns no timestamp. */
export interface CastVoteResponse {
  id: string;
  dispute_id: string;
  market_id: string;
  voter_id: string;
  selected_outcome: BetSide;
}

/** Every vote on a dispute or community resolution, with the caller's own. */
export interface CallerVoteTally extends VoteTally {
  /** The signed-in caller's own vote; null without one, and for guests. */
  vote: BetSide | null;
}

export interface CommunityVote {
  id: string;
  market_id: string;
  voter_id: string;
  selected_outcome: BetSide;
  created_at: string;
}

export interface NotificationResponse {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  /** Slug of the market in metadata, when the reader can see that market. */
  market_slug?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface PricePoint {
  timestamp: string;
  probability: number;
}

export interface BadgeDefinition {
  id: string;
  track: string;
  tier: number;
  name: string;
  description: string;
  threshold: number;
  color: string;
}

export interface UserBadge {
  id: string;
  user_id: string;
  badge_id: string;
  track: string;
  tier: number;
  earned_at: string;
  badge_definitions: BadgeDefinition;
}

export interface TrackProgress {
  track: string;
  track_display_name: string;
  track_description: string;
  current_value: number;
  next_threshold: number | null;
  current_tier: number;
  max_tier: number;
  tiers: BadgeDefinition[];
}

export interface RewardsResponse {
  tracks: TrackProgress[];
  badges: UserBadge[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Parimutuel yes-probability derived from pool totals
// TODO: later, consider taking into account the fee charged if we're reflecting payout
export function getMarketProbability(
  market: Pick<Market, "yes_pool_total" | "no_pool_total">,
): number {
  const total = market.yes_pool_total + market.no_pool_total;
  if (total === 0) return 50;
  return Math.round((market.yes_pool_total / total) * 100);
}

/** Total coins staked: the Yes/No pools, or every option's pool. */
export function getMarketPool(
  market: Pick<
    Market,
    "market_type" | "yes_pool_total" | "no_pool_total" | "options"
  >,
): number {
  if (market.market_type === "multichoice") {
    return (market.options ?? []).reduce((sum, o) => sum + o.pool_total, 0);
  }
  return market.yes_pool_total + market.no_pool_total;
}

// A market is only bettable if its DB status is 'open' AND close_at is still
// in the future. The backend state machine transitions open→closed lazily on
// endpoint hits, so there's a window where `status === "open"` lingers after
// `close_at` has elapsed. Checking both here closes that window client-side
// and keeps the bet button in sync with what `place_bet` will actually accept.
export function isMarketOpen(
  market: Pick<Market, "status" | "close_at">,
): boolean {
  if (market.status !== "open") return false;
  return new Date(market.close_at).getTime() > Date.now();
}

export type CreatorFollowUpItem = Pick<
  Market,
  "id" | "slug" | "title" | "close_at" | "resolution_criteria"
>;
export interface CreatorFollowUpPage {
  items: CreatorFollowUpItem[];
  total: number;
}
