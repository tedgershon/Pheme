import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listUsers } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import {
  fetchUserDirectory,
  USER_DIRECTORY_BATCH,
  userDirectoryQuery,
} from "@/lib/query/queries/admin";
import type { DirectoryUser, UserDirectoryPage } from "@/lib/types";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  listUsers: vi.fn(),
}));

const account = (andrewId: string): DirectoryUser => ({
  id: `id-${andrewId}`,
  andrew_id: andrewId,
  username: null,
  display_name: null,
  role: "user",
  created_at: "2026-01-01T00:00:00+00:00",
});

/** Pages of `size` accounts, the way the API cuts a sorted directory. */
function pages(andrewIds: string[], size: number): UserDirectoryPage[] {
  const out: UserDirectoryPage[] = [];
  for (let i = 0; i < andrewIds.length; i += size) {
    const users = andrewIds.slice(i, i + size).map(account);
    const last = i + size >= andrewIds.length;
    out.push({
      users,
      next_cursor: last ? null : users[users.length - 1].andrew_id,
    });
  }
  return out;
}

const SORTED = Array.from(
  { length: 23 },
  (_, i) => `acct${String(i).padStart(2, "0")}`,
);

beforeEach(() => {
  vi.mocked(listUsers).mockReset();
});

describe("fetchUserDirectory", () => {
  it("reads batch after batch until the cursor runs out", async () => {
    const batches = pages(SORTED, 10);
    for (const batch of batches)
      vi.mocked(listUsers).mockResolvedValueOnce(batch);
    const signal = new AbortController().signal;

    const users = await fetchUserDirectory("", signal);

    expect(users.map((u) => u.andrew_id)).toEqual(SORTED);
    expect(vi.mocked(listUsers).mock.calls).toEqual([
      [{ q: "", after: null, limit: USER_DIRECTORY_BATCH }, signal],
      [{ q: "", after: "acct09", limit: USER_DIRECTORY_BATCH }, signal],
      [{ q: "", after: "acct19", limit: USER_DIRECTORY_BATCH }, signal],
    ]);
  });

  it("sends the trimmed filter with every batch", async () => {
    const batches = pages(["Bravo", "bravo", "BRAVO2"], 2);
    for (const batch of batches)
      vi.mocked(listUsers).mockResolvedValueOnce(batch);

    const users = await fetchUserDirectory("  bra ");

    expect(users.map((u) => u.andrew_id)).toEqual(["Bravo", "bravo", "BRAVO2"]);
    expect(vi.mocked(listUsers).mock.calls.map(([params]) => params)).toEqual([
      { q: "bra", after: null, limit: USER_DIRECTORY_BATCH },
      { q: "bra", after: "bravo", limit: USER_DIRECTORY_BATCH },
    ]);
  });

  it("returns an empty directory after one request", async () => {
    vi.mocked(listUsers).mockResolvedValueOnce({
      users: [],
      next_cursor: null,
    });

    expect(await fetchUserDirectory("nobody")).toEqual([]);
    expect(listUsers).toHaveBeenCalledTimes(1);
  });
});

describe("userDirectoryQuery", () => {
  it("keys the directory by the trimmed filter under the admin users key", async () => {
    expect(userDirectoryQuery(" abc ").queryKey).toEqual([
      "admin",
      "users",
      "abc",
    ]);
    expect(userDirectoryQuery("").queryKey).toEqual(["admin", "users", ""]);

    const qc = new QueryClient();
    vi.mocked(listUsers).mockResolvedValueOnce(pages(SORTED, 50)[0]);
    await qc.fetchQuery(userDirectoryQuery(""));
    await qc.invalidateQueries({ queryKey: queryKeys.admin.usersAll });
    expect(
      qc.getQueryState(userDirectoryQuery("").queryKey)?.isInvalidated,
    ).toBe(true);
  });
});
