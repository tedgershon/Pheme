import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { DirectoryUser } from "@/lib/types";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

export const creatorFollowUpQuery = (offset: number, limit: number) =>
  queryOptions({
    queryKey: queryKeys.admin.creatorFollowUp(offset, limit),
    queryFn: () => api.getCreatorFollowUp(offset, limit),
    staleTime: STALE.ADMIN,
    refetchInterval: 60_000,
  });

export const marketsForReviewQuery = () =>
  queryOptions({
    queryKey: queryKeys.markets.review,
    queryFn: () => api.getMarketsForReview(),
    staleTime: STALE.ADMIN,
  });

export const adminReviewQueueQuery = () =>
  queryOptions({
    queryKey: queryKeys.admin.reviewQueue,
    queryFn: () => api.getAdminReviewQueue(),
    staleTime: STALE.ADMIN,
  });

export const adminDisputeCasesQuery = (params: api.AdminDisputeCaseParams) =>
  queryOptions({
    queryKey: queryKeys.admin.disputeCasePage(params),
    queryFn: () => api.getAdminDisputeCases(params),
    staleTime: STALE.ADMIN,
    placeholderData: (previous) => previous,
  });

/** Accounts per request; the API accepts up to 500. */
export const USER_DIRECTORY_BATCH = 500;

/**
 * Every account whose Andrew ID contains `query` (everyone when blank), A to Z
 * ignoring case. Reads batch after batch until the API reports no more, so no
 * page or database row limit cuts the directory short.
 */
export async function fetchUserDirectory(
  query: string,
  signal?: AbortSignal,
): Promise<DirectoryUser[]> {
  const q = query.trim();
  const users: DirectoryUser[] = [];
  let after: string | null = null;
  do {
    const page = await api.listUsers(
      { q, after, limit: USER_DIRECTORY_BATCH },
      signal,
    );
    users.push(...page.users);
    after = page.next_cursor;
  } while (after);
  return users;
}

export const userDirectoryQuery = (query: string) =>
  queryOptions({
    queryKey: queryKeys.admin.users(query.trim()),
    queryFn: ({ signal }) => fetchUserDirectory(query, signal),
    staleTime: STALE.ADMIN,
  });
