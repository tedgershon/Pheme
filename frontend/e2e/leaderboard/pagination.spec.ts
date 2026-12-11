import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";

interface Options {
  count: number;
  /** One-based position of the signed-in user, if ranked. */
  you?: number;
  /** Rank for a one-based position, for ties. */
  rankAt?: (position: number) => number;
}

function entries({ count, you, rankAt = (position) => position }: Options) {
  return Array.from({ length: count }, (_, index) => {
    const position = index + 1;
    return {
      rank: rankAt(position),
      id: position === you ? ROLE_IDS.user : `rank-${position}`,
      display_name: `Player ${position}`,
      username: `player${position}`,
      points: 1000 - index,
      avatar_url: null,
      equipped_badges: {},
      display_badges: [],
    };
  });
}

/** Serves each period's ranking and counts the requests. */
async function mockPoints(
  page: Page,
  byPeriod: Record<string, ReturnType<typeof entries>>,
) {
  const requests: string[] = [];
  await page.route("**/api/leaderboard/points?*", (route) => {
    const period = new URL(route.request().url()).searchParams.get("period");
    requests.push(period ?? "");
    return route.fulfill({ json: byPeriod[period ?? ""] ?? [] });
  });
  return requests;
}

/**
 * Opens This week from All time. The server prefetches the board for the URL
 * it renders, which page.route cannot intercept; switching the period on the
 * page makes the browser fetch the mocked ranking.
 */
async function openThisWeek(page: Page) {
  await page.goto("/leaderboard/all");
  await page.getByRole("button", { name: "This week" }).click();
  await expect(page).toHaveURL(/\/leaderboard$/);
}

test("pages through cached points and resets when the period changes", async ({
  page,
  signInAs,
}) => {
  const requests = await mockPoints(page, {
    weekly: entries({
      count: 16,
      you: 16,
      rankAt: (position) => Math.min(position, 15),
    }),
    monthly: entries({ count: 20 }),
  });
  await signInAs("user");
  await openThisWeek(page);

  const ranking = page.getByRole("region", { name: "Points ranking" });
  const tie = ranking.getByText("T-15", { exact: true });
  const pinned = ranking.getByRole("list", { name: "Your rank" });
  const second = ranking.getByRole("button", { name: "Page 2" });
  const first = ranking.getByRole("button", { name: "Page 1" });
  await expect(pinned).toContainText("Player 16");
  await expect(
    ranking.getByRole("listitem").filter({ hasText: "Player 15" }),
  ).toContainText("T-15");
  await expect(first).toHaveAttribute("aria-current", "page");
  const fetched = requests.length;

  await second.focus();
  await page.keyboard.press("Enter");
  await expect(tie).toBeVisible();
  await expect(pinned).toHaveCount(0);
  await expect(ranking.getByRole("listitem")).toContainText("You");
  await expect(second).toHaveAttribute("aria-current", "page");
  await expect(second).toBeFocused();

  await first.click();
  await expect(pinned).toBeVisible();
  await expect(first).toHaveAttribute("aria-current", "page");
  await expect(first).toBeFocused();
  await second.click();
  await expect(second).toHaveAttribute("aria-current", "page");
  expect(requests).toHaveLength(fetched);

  await page.getByRole("button", { name: "This month" }).click();
  await expect(ranking.getByText("Showing 1–15 of 20")).toBeVisible();
  await expect(first).toHaveAttribute("aria-current", "page");
  await expect(second).toBeVisible();
});

test("shows the range and your podium place when all students fit on the podium", async ({
  page,
  signInAs,
}) => {
  await mockPoints(page, { weekly: entries({ count: 2, you: 2 }) });
  await signInAs("user");
  await openThisWeek(page);
  const podium = page.getByRole("region", { name: /top callers/i });
  await expect(podium.getByText("You", { exact: true })).toBeVisible();
  await expect(page.getByText("Showing 1–2 of 2")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Ranking pages" }),
  ).toHaveCount(0);
});
