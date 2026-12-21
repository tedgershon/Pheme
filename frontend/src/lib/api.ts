import * as Sentry from "@sentry/nextjs";
import type { Session } from "@supabase/supabase-js";
import { isRejectedSession } from "./auth-errors";
import type { ContactRequest } from "./contact";
import type { PhotoStore, StoredPhoto } from "./profile-photo";
import { sessionChanged } from "./query/optimistic";
import { SESSION_EXPIRED, signInPath } from "./sign-in-redirect";
import { supabase } from "./supabase";
import type {
  AdminDisputeCasePage,
  AdminResolveMarketRequest,
  AdminResolveMarketResponse,
  AdminReviewItem,
  AdminStats,
  BackrollRequest,
  BackrollResponse,
  BadgeDefinition,
  Bet,
  CallerVoteTally,
  CastVoteRequest,
  CastVoteResponse,
  ClaimDailyResponse,
  ClimberEntry,
  ClimberPeriod,
  CommunityVote,
  CreateMarketRequest,
  CreateProfileRequest,
  CreatorFollowUpPage,
  DashboardActivity,
  DashboardPeriod,
  DirectoryUser,
  DisputeEligibility,
  DisputeResponse,
  DisputeSubmissionList,
  DisputeSubmissionResponse,
  EquippedBadgesMap,
  FileDisputeRequest,
  LeaderboardEntry,
  Market,
  MarketQueues,
  NotificationResponse,
  PlaceBetRequest,
  PlaceBetResponse,
  PointsEntry,
  ProfileSaveResult,
  ProfileUpdateResult,
  RankingPeriod,
  ResolveMarketRequest,
  ResolveMarketResponse,
  ReviewApprovalResponse,
  ReviewedMarket,
  ReviewMarketRequest,
  ReviewMarketResponse,
  RewardsResponse,
  Transaction,
  TransactionCategory,
  UserBadge,
  UserDirectoryPage,
  UserProfile,
  WeeklyLeaderboardResponse,
  WinStreakEntry,
} from "./types";

export const MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  code: string;
  message: string;
  errors?: { field: string; message: string; type: string }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFieldError(
  value: unknown,
): value is { field: string; message: string } {
  return (
    isRecord(value) &&
    typeof value.field === "string" &&
    typeof value.message === "string"
  );
}

/** Parse the backend error envelope `{ detail: { code, message, errors? } }`. */
function parseErrorBody(raw: string): ApiErrorBody | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const detail = isRecord(parsed) ? parsed.detail : undefined;
  if (
    !isRecord(detail) ||
    typeof detail.code !== "string" ||
    typeof detail.message !== "string"
  ) {
    return null;
  }
  if (detail.errors === undefined) {
    return { code: detail.code, message: detail.message };
  }
  if (!Array.isArray(detail.errors) || !detail.errors.every(isFieldError)) {
    return null;
  }
  return {
    code: detail.code,
    message: detail.message,
    errors: detail.errors as ApiErrorBody["errors"],
  };
}

/** Code for a response that does not follow the backend error contract. */
export const INVALID_RESPONSE = "INVALID_RESPONSE";

export class ApiError extends Error {
  public readonly code: string;
  public readonly userMessage: string;
  public readonly fieldErrors: { field: string; message: string }[];
  /** Backend `x-request-id`, matching `extra.request_id` on its Sentry event. */
  public readonly requestId: string | null;

  constructor(
    public readonly status: number,
    public readonly raw: string,
    requestId: string | null = null,
  ) {
    const body = parseErrorBody(raw);
    const message = body?.message ?? "The server sent an unexpected response.";
    super(message);
    this.name = "ApiError";
    this.code = body?.code ?? INVALID_RESPONSE;
    this.userMessage = message;
    this.fieldErrors = (body?.errors ?? []).map(({ field, message }) => ({
      field,
      message,
    }));
    this.requestId = requestId;
  }
}

/**
 * Report a server failure or a response outside the error contract so the
 * browser event can be matched to the backend event by request ID. Expected
 * 4xx responses are not reported. The path omits the query string, which can
 * carry search text.
 */
function reportServerError(error: ApiError, path: string) {
  if (error.status < 500 && error.code !== INVALID_RESPONSE) return;
  Sentry.captureException(error, {
    tags: {
      error_code: error.code,
      http_status: String(error.status),
      ...(error.requestId ? { request_id: error.requestId } : {}),
    },
    extra: { path: path.split("?")[0] },
  });
}

export function parseApiError(
  err: unknown,
  fallback = "Something went wrong.",
): { code: string; message: string; fieldErrors: ApiError["fieldErrors"] } {
  if (err instanceof ApiError) {
    return {
      code: err.code,
      message: err.userMessage,
      fieldErrors: err.fieldErrors,
    };
  }
  if (err instanceof Error && err.name === "AbortError") {
    return { code: "ABORTED", message: "Request cancelled.", fieldErrors: [] };
  }
  if (err instanceof TypeError && /fetch/i.test(err.message)) {
    return {
      code: "NETWORK_ERROR",
      message: "Connection failed. Check your internet.",
      fieldErrors: [],
    };
  }
  return { code: "UNKNOWN", message: fallback, fieldErrors: [] };
}

export interface ProfileSession {
  userId: string;
  isCurrent(): boolean;
}

function checkProfileSession(owner?: ProfileSession, session?: Session | null) {
  if (owner && (!owner.isCurrent() || owner.userId !== session?.user.id)) {
    throw sessionChanged();
  }
}

async function accessToken(owner?: ProfileSession): Promise<string | null> {
  // browser client can't read cookies on the server — skip auth there
  // (server prefetch only hits public endpoints anyway)
  if (typeof window === "undefined") return null;
  if (!supabase) throw authUnavailable();
  const { data, error } = await supabase.auth.getSession().catch(() => {
    throw authUnavailable();
  });
  if (error) throw authUnavailable();
  checkProfileSession(owner, data.session);
  if (!data.session) return null;
  if (data.session.access_token) return data.session.access_token;
  throw authUnavailable();
}

function authUnavailable() {
  return new ApiError(
    503,
    JSON.stringify({
      detail: {
        code: "AUTH_UNAVAILABLE",
        message: "The sign-in service is unavailable. Try again shortly.",
      },
    }),
  );
}

// Session-expiry handling (#86, docs/AUTHZ_MATRIX.md section 2). A 401 to a
// request that carried a token means the API rejected the session. The client
// refreshes it once and retries; if the retry is rejected too, it clears the
// local session and sends the user to sign in, then back to this page. Shared
// across concurrent requests, so a burst of 401s refreshes and redirects once.
let refreshing: Promise<Session | null> | null = null;
let sessionEnded = false;

function refreshAccessToken(): Promise<Session | null> {
  const client = supabase;
  if (!client || sessionEnded) return Promise.resolve(null);
  refreshing ??= Promise.resolve()
    .then(() => client.auth.refreshSession())
    .then(({ data, error }) => {
      if (error) {
        if (isRejectedSession(error)) return null;
        throw error;
      }
      if (!data.session) return null;
      if (data.session.access_token) return data.session;
      throw authUnavailable();
    })
    .catch(() => {
      throw authUnavailable();
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function endRejectedSession() {
  if (sessionEnded || typeof window === "undefined") return;
  sessionEnded = true;
  try {
    // "local" revokes only this session (other devices stay signed in) and
    // deletes its cookie. If the logout call itself fails, supabase-js keeps
    // the cookie; the reason parameter still keeps /sign-in from bouncing back.
    await supabase?.auth.signOut({ scope: "local" });
  } catch {
    // Same as above: the redirect below does not depend on the sign-out.
  }
  window.location.assign(signInPath(window.location.pathname, SESSION_EXPIRED));
}

function send(
  apiBase: string,
  path: string,
  options: RequestInit | undefined,
  token: string | null,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${apiBase}${path}`, {
    ...options,
    headers: { ...headers, ...options?.headers },
  });
}

async function apiFetch<T>(
  path: string,
  options?: RequestInit,
  {
    anonymous = false,
    owner,
  }: { anonymous?: boolean; owner?: ProfileSession } = {},
): Promise<T> {
  const apiBase = process.env.NEXT_PUBLIC_API_URL;
  if (!apiBase) {
    throw new ApiError(
      503,
      JSON.stringify({
        detail: {
          code: "API_UNAVAILABLE",
          message: "The Pheme API is unavailable.",
        },
      }),
    );
  }
  // Anonymous requests skip the session, so they work while Auth is down.
  const token = anonymous ? null : await accessToken(owner);
  if (owner && !owner.isCurrent()) throw sessionChanged();
  let res = await send(apiBase, path, options, token);

  // Without a token a 401 is ordinary (anonymous browsing): no refresh, no
  // redirect. A 401 is sent before the handler runs, so a retry is safe.
  if (res.status === 401 && token) {
    if (owner && !owner.isCurrent()) throw sessionChanged();
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      checkProfileSession(owner, refreshed);
      res = await send(apiBase, path, options, refreshed.access_token);
    }
    if (res.status === 401) {
      if (owner && !owner.isCurrent()) throw sessionChanged();
      await endRejectedSession();
    }
  }

  const raw = await res.text();

  if (!res.ok) {
    const error = new ApiError(
      res.status,
      raw,
      res.headers.get("x-request-id"),
    );
    reportServerError(error, path);
    throw error;
  }

  if (!raw) {
    return undefined as T;
  }

  return JSON.parse(raw) as T;
}

/**
 * Optional per-call options for endpoints that can be invoked from an effect
 * whose dependencies may change mid-flight. Pass an AbortSignal to cancel the
 * request when the effect re-runs or the component unmounts; a DOMException
 * named "AbortError" will be thrown and should generally be ignored.
 */
export interface FetchOpts {
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Contact form  –  POST /api/contact (public; no session needed)
// ---------------------------------------------------------------------------

export function submitContactRequest(
  body: ContactRequest,
): Promise<{ status: "received" }> {
  return apiFetch(
    "/api/contact",
    { method: "POST", body: JSON.stringify(body) },
    { anonymous: true },
  );
}

// ---------------------------------------------------------------------------
// Auth  –  POST /api/auth/*
// ---------------------------------------------------------------------------

/** The account snapshot; also records today's login visit. */
export function getMe(owner?: ProfileSession): Promise<UserProfile> {
  return apiFetch("/api/auth/me", undefined, { owner });
}

/** Saves the profile; the result is not the account snapshot (#222). */
export function createProfile(
  body: CreateProfileRequest,
): Promise<ProfileSaveResult> {
  return apiFetch("/api/auth/profile", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateProfile(
  body: {
    username?: string;
    /** Null clears it. */
    display_name?: string | null;
    equipped_badges?: EquippedBadgesMap;
    avatar_url?: string | null;
  },
  owner?: ProfileSession,
): Promise<ProfileUpdateResult> {
  return apiFetch(
    "/api/auth/profile",
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
    { owner },
  );
}

/**
 * The user's folder in the public avatars bucket, which the browser writes
 * directly (storage policies limit each user to their own folder). The order
 * of uploads, the profile save and deletions is in `saveProfileWithPhoto`.
 */
export function avatarStore(userId: string): PhotoStore {
  function bucket() {
    if (!supabase) throw new Error("Supabase not configured");
    return supabase.storage.from("avatars");
  }
  const stored = (path: string): StoredPhoto => ({
    path,
    url: bucket().getPublicUrl(path).data.publicUrl,
  });

  return {
    pathOf(url) {
      const folder = stored(`${userId}/`).url;
      if (!url.startsWith(folder)) return null;
      try {
        const name = decodeURI(url.slice(folder.length));
        return name && !name.includes("/") ? `${userId}/${name}` : null;
      } catch {
        return null;
      }
    },
    async list() {
      const paths = [];
      // Use the same ordering on each page, and collect all paths before deleting.
      for (let offset = 0; ; offset += 100) {
        const { data, error } = await bucket().list(userId, {
          limit: 100,
          offset,
          sortBy: { column: "name", order: "asc" },
        });
        if (error) throw error;
        paths.push(
          ...(data ?? [])
            .filter((item) => item.id)
            .map((item) => `${userId}/${item.name}`),
        );
        if (!data || data.length < 100) return paths;
      }
    },
    async upload(file, revision) {
      if (!file.type.startsWith("image/")) {
        throw new Error("Please select an image file.");
      }
      if (file.size > MAX_PROFILE_AVATAR_BYTES) {
        throw new Error(
          "Profile photo is too large. Please upload an image under 5 MB.",
        );
      }
      const ext = file.name.split(".").pop() ?? "jpg";
      // A new name each time, so the file a saved profile names is never replaced.
      const path = `${userId}/avatar-v${revision}-${randomHex(8)}.${ext}`;
      const { error } = await bucket().upload(path, file, { upsert: false });
      if (error) throw error;
      return stored(path);
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket().remove(paths);
      if (error) throw error;
    },
  };
}

/** Random hex digits; `crypto.randomUUID` needs a secure context, this does not. */
function randomHex(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function claimDaily(): Promise<ClaimDailyResponse> {
  return apiFetch("/api/auth/claim-daily", { method: "POST" });
}

// ---------------------------------------------------------------------------
// Markets  –  /api/markets
// ---------------------------------------------------------------------------

export interface ListMarketsParams {
  status?: string;
  category?: string;
  limit?: number;
  offset?: number;
}

export function listMarkets(
  params?: ListMarketsParams,
  opts?: FetchOpts,
): Promise<Market[]> {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.category) sp.set("category", params.category);
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch(`/api/markets${qs ? `?${qs}` : ""}`, {
    signal: opts?.signal,
  });
}

/** One market by its UUID or its slug; both follow the same visibility rules. */
export function getMarket(
  marketIdOrSlug: string,
  opts?: FetchOpts,
): Promise<Market> {
  return apiFetch(`/api/markets/${encodeURIComponent(marketIdOrSlug)}`, {
    signal: opts?.signal,
  });
}

export function createMarket(body: CreateMarketRequest): Promise<Market> {
  return apiFetch("/api/markets", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function resolveMarket(
  marketId: string,
  body: ResolveMarketRequest,
): Promise<ResolveMarketResponse> {
  return apiFetch(`/api/markets/${marketId}/resolve`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function startCommunityResolution(marketId: string): Promise<Market> {
  return apiFetch(`/api/markets/${marketId}/community-resolution`, {
    method: "POST",
  });
}

export function fileDispute(
  marketId: string,
  body: FileDisputeRequest,
): Promise<DisputeSubmissionResponse> {
  return apiFetch(`/api/markets/${marketId}/dispute`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getDispute(
  marketId: string,
  opts?: FetchOpts,
): Promise<DisputeResponse> {
  return apiFetch(`/api/markets/${marketId}/dispute`, { signal: opts?.signal });
}

export function listDisputeSubmissions(
  marketId: string,
  params?: { limit?: number; offset?: number },
  opts?: FetchOpts,
): Promise<DisputeSubmissionList> {
  const qs = new URLSearchParams();
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  if (params?.offset !== undefined) qs.set("offset", String(params.offset));
  const suffix = qs.size ? `?${qs}` : "";
  return apiFetch(`/api/markets/${marketId}/dispute/submissions${suffix}`, {
    signal: opts?.signal,
  });
}

export function getDisputeEligibility(
  marketId: string,
  opts?: FetchOpts,
): Promise<DisputeEligibility> {
  return apiFetch(`/api/markets/${marketId}/dispute/eligibility`, {
    signal: opts?.signal,
  });
}

export function castDisputeVote(
  marketId: string,
  body: CastVoteRequest,
): Promise<CastVoteResponse> {
  return apiFetch(`/api/markets/${marketId}/dispute/vote`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getDisputeVoteTally(
  marketId: string,
  opts?: FetchOpts,
): Promise<CallerVoteTally> {
  return apiFetch(`/api/markets/${marketId}/dispute/votes/tally`, {
    signal: opts?.signal,
  });
}

// ---------------------------------------------------------------------------
// Community Resolution Votes  –  /api/markets/:id/community-vote(s)
// ---------------------------------------------------------------------------

export function castCommunityVote(
  marketId: string,
  body: CastVoteRequest,
): Promise<CommunityVote> {
  return apiFetch(`/api/markets/${marketId}/community-vote`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getCommunityVoteTally(
  marketId: string,
  opts?: FetchOpts,
): Promise<CallerVoteTally> {
  return apiFetch(`/api/markets/${marketId}/community-votes/tally`, {
    signal: opts?.signal,
  });
}

export function listResolutionMarkets(opts?: FetchOpts): Promise<Market[]> {
  return apiFetch("/api/markets/resolutions", { signal: opts?.signal });
}

export function getHotMarkets(limit = 5): Promise<Market[]> {
  return apiFetch(`/api/markets/hot?limit=${limit}`);
}

export function getTrendingMarkets(limit = 3): Promise<Market[]> {
  return apiFetch(`/api/markets/trending?limit=${limit}`);
}

export function getTopMarkets(limit = 3): Promise<Market[]> {
  return apiFetch(`/api/markets/top?limit=${limit}`);
}

// ---------------------------------------------------------------------------
// Bets  –  /api/markets/:id/bets
// ---------------------------------------------------------------------------

export function placeBet(
  marketId: string,
  body: PlaceBetRequest,
): Promise<PlaceBetResponse> {
  return apiFetch(`/api/markets/${marketId}/bets`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export interface ListBetsParams {
  limit?: number;
  offset?: number;
}

export function listBetsForMarket(
  marketId: string,
  params?: ListBetsParams,
  opts?: FetchOpts,
): Promise<Bet[]> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch(`/api/markets/${marketId}/bets${qs ? `?${qs}` : ""}`, {
    signal: opts?.signal,
  });
}

// ---------------------------------------------------------------------------
// Portfolio  –  /api/portfolio, /api/transactions
// ---------------------------------------------------------------------------

export function getMyProposedMarkets(opts?: FetchOpts): Promise<Market[]> {
  return apiFetch("/api/portfolio/proposed-markets", { signal: opts?.signal });
}

export function getPortfolio(opts?: FetchOpts): Promise<Bet[]> {
  return apiFetch("/api/portfolio", { signal: opts?.signal });
}

export interface ListTransactionsParams {
  category?: TransactionCategory;
  /** YYYY-MM-DD in New York, included in the range; so is `end_date`. */
  start_date?: string;
  end_date?: string;
  limit?: number;
  offset?: number;
}

/** What narrows the ledger, as opposed to paging through it. */
export type TransactionFilterParams = Omit<
  ListTransactionsParams,
  "limit" | "offset"
>;

export function getTransactionsPage(
  params?: ListTransactionsParams,
  opts?: FetchOpts,
): Promise<{ rows: Transaction[]; total: number }> {
  const sp = new URLSearchParams({ include_total: "true" });
  if (params?.category) sp.set("category", params.category);
  if (params?.start_date) sp.set("start_date", params.start_date);
  if (params?.end_date) sp.set("end_date", params.end_date);
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch(`/api/transactions${qs ? `?${qs}` : ""}`, {
    signal: opts?.signal,
  });
}

// ---------------------------------------------------------------------------
// Leaderboard  –  /api/leaderboard
// ---------------------------------------------------------------------------

export function getLeaderboard(params?: {
  limit?: number;
}): Promise<LeaderboardEntry[]> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  return apiFetch(`/api/leaderboard${qs ? `?${qs}` : ""}`);
}

// The API's maximum, so a signed-in user can usually find their own row.
const RANKING_LIMIT = "100";

function rankingParams(period: RankingPeriod, category: string | null) {
  const params = new URLSearchParams({ period, limit: RANKING_LIMIT });
  if (category) params.set("category", category);
  return params;
}

export function getPointsLeaderboard(
  period: RankingPeriod,
  category: string | null,
  signal?: AbortSignal,
): Promise<PointsEntry[]> {
  return apiFetch(
    `/api/leaderboard/points?${rankingParams(period, category)}`,
    { signal },
  );
}

export function getClimbersLeaderboard(
  period: ClimberPeriod,
  category: string | null,
  signal?: AbortSignal,
): Promise<ClimberEntry[]> {
  return apiFetch(
    `/api/leaderboard/climbers?${rankingParams(period, category)}`,
    { signal },
  );
}

export function getWinStreakLeaderboard(
  signal?: AbortSignal,
): Promise<WinStreakEntry[]> {
  return apiFetch(`/api/leaderboard/win-streaks?limit=${RANKING_LIMIT}`, {
    signal,
  });
}

/** The signed-in user's own current and longest win streak. */
export function getMyWinStreak(
  signal?: AbortSignal,
): Promise<{ current_streak: number; longest_streak: number }> {
  return apiFetch("/api/portfolio/win-streak", { signal });
}

export function getWeeklyLeaderboard(
  limit = 10,
): Promise<WeeklyLeaderboardResponse> {
  return apiFetch(`/api/leaderboard/weekly?limit=${limit}`);
}

// ---------------------------------------------------------------------------
// Admin  –  /api/admin
// ---------------------------------------------------------------------------

export function getAdminStats(): Promise<AdminStats> {
  return apiFetch("/api/admin/stats");
}

export function getDashboardActivity(
  period: DashboardPeriod,
): Promise<DashboardActivity> {
  return apiFetch(`/api/admin/dashboard/activity?period=${period}`);
}

export function getCreatorFollowUp(
  offset: number,
  limit: number,
): Promise<CreatorFollowUpPage> {
  return apiFetch(
    `/api/admin/creator-follow-up?offset=${offset}&limit=${limit}`,
  );
}

export function proposeOverdueResolution(
  marketId: string,
  outcome: "YES" | "NO",
  evidence: string,
): Promise<ResolveMarketResponse> {
  return apiFetch(`/api/admin/markets/${marketId}/propose`, {
    method: "POST",
    body: JSON.stringify({ outcome, evidence }),
  });
}

export function getMarketQueues(): Promise<MarketQueues> {
  return apiFetch("/api/admin/dashboard/queues");
}

export function listUsers(
  params: { q?: string; after?: string | null; limit?: number },
  signal?: AbortSignal,
): Promise<UserDirectoryPage> {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.after) search.set("after", params.after);
  if (params.limit) search.set("limit", String(params.limit));
  const qs = search.toString();
  return apiFetch(`/api/admin/users${qs ? `?${qs}` : ""}`, { signal });
}

export function updateUserRole(
  userId: string,
  role: string,
): Promise<DirectoryUser> {
  return apiFetch(`/api/admin/users/${userId}/role`, {
    method: "PUT",
    body: JSON.stringify({ role }),
  });
}

export function getMarketsForReview(): Promise<{
  pending: Market[];
  approved: Market[];
  denied: Market[];
}> {
  return apiFetch("/api/admin/markets/review");
}

/**
 * The two actions answer differently: approving returns a summary, denying an
 * array holding the denied market. The overloads follow `body.action`.
 */
export function reviewMarket(
  marketId: string,
  body: ReviewMarketRequest & { action: "approve" },
): Promise<ReviewApprovalResponse>;
export function reviewMarket(
  marketId: string,
  body: ReviewMarketRequest & { action: "deny" },
): Promise<ReviewedMarket[]>;
export function reviewMarket(
  marketId: string,
  body: ReviewMarketRequest,
): Promise<ReviewMarketResponse>;
export function reviewMarket(
  marketId: string,
  body: ReviewMarketRequest,
): Promise<ReviewMarketResponse> {
  return apiFetch(`/api/admin/markets/${marketId}/review`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getAdminReviewQueue(): Promise<AdminReviewItem[]> {
  return apiFetch("/api/admin/markets/admin-review");
}

export interface AdminDisputeCaseParams {
  status?: "disputed" | "admin_review";
  limit?: number;
  offset?: number;
}

export function getAdminDisputeCases(
  params?: AdminDisputeCaseParams,
): Promise<AdminDisputeCasePage> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  if (params?.offset !== undefined) qs.set("offset", String(params.offset));
  const suffix = qs.size ? `?${qs}` : "";
  return apiFetch(`/api/admin/markets/disputes${suffix}`);
}

export function adminResolveMarket(
  marketId: string,
  body: AdminResolveMarketRequest,
): Promise<AdminResolveMarketResponse> {
  return apiFetch(`/api/admin/markets/${marketId}/resolve`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function backrollMarket(
  marketId: string,
  body: BackrollRequest,
): Promise<BackrollResponse> {
  return apiFetch(`/api/admin/markets/${marketId}/backroll`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// Notifications  –  /api/notifications
// ---------------------------------------------------------------------------

export function listNotifications(params?: {
  limit?: number;
  offset?: number;
}): Promise<NotificationResponse[]> {
  const sp = new URLSearchParams();
  if (params?.limit != null) sp.set("limit", String(params.limit));
  if (params?.offset != null) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch(`/api/notifications${qs ? `?${qs}` : ""}`);
}

export function getUnreadNotificationCount(): Promise<{ count: number }> {
  return apiFetch("/api/notifications/unread-count");
}

export function markNotificationsRead(): Promise<{ status: string }> {
  return apiFetch("/api/notifications/read", { method: "POST" });
}

export function markNotificationRead(
  notificationId: string,
): Promise<{ status: string }> {
  return apiFetch(`/api/notifications/${notificationId}/read`, {
    method: "POST",
  });
}

export function deleteNotification(
  notificationId: string,
): Promise<{ status: string }> {
  return apiFetch(`/api/notifications/${notificationId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Rewards  –  /api/rewards
// ---------------------------------------------------------------------------

export function getUserRewards(): Promise<RewardsResponse> {
  return apiFetch("/api/rewards");
}

export function getBadgeDefinitions(
  signal?: AbortSignal,
): Promise<BadgeDefinition[]> {
  return apiFetch("/api/rewards/badges", { signal });
}

export function getUserBadges(userId: string): Promise<UserBadge[]> {
  return apiFetch(`/api/rewards/badges/${userId}`);
}

export function checkBadges(): Promise<{ new_badges: unknown[] }> {
  return apiFetch("/api/rewards/check", { method: "POST" });
}
