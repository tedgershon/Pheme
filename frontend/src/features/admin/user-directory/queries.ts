import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";
import type { DirectoryUser } from "@/lib/types";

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
