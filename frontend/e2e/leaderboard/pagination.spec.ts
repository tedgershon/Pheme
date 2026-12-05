// Points leaderboard pages (#166): 15 students a page with the podium counted
// on the first, Previous and Next through the top 100 the client fetched, and
// the signed-in student's row highlighted on its page and pinned on others.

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
      andrew_id: `player-${position}`,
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

function board(page: Page) {
  const ranking = page.getByRole("region", { name: "Points ranking" });
  return {
    ranking,
    podium: page.getByRole("heading", { name: /top callers/ }),
    rows: ranking.locator("ol:not([aria-label]) > li"),
    ranks: ranking.locator("ol:not([aria-label]) > li > span:first-child"),
    pinned: ranking.getByRole("list", { name: "Your rank" }),
    range: ranking.getByText(/^Showing /),
    pages: ranking.getByRole("navigation", { name: "Ranking pages" }),
    previous: ranking.getByRole("button", { name: "Previous" }),
    next: ranking.getByRole("button", { name: "Next" }),
  };
}

const labels = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => String(from + index));

test("pages through 100 students 15 at a time with the signed-in student pinned", async ({
  page,
  signInAs,
}) => {
  const requests = await mockPoints(page, {
    // Positions 14 to 17 share rank 14 across the first page break.
    weekly: entries({
      count: 100,
      you: 40,
      rankAt: (position) => (position >= 14 && position <= 17 ? 14 : position),
    }),
    monthly: entries({ count: 20 }),
  });
  await signInAs("user");
  await openThisWeek(page);
  const b = board(page);

  await expect(b.range).toHaveText("Showing 1–15 of 100+");
  await expect(b.podium).toBeVisible();
  await expect(b.ranks).toHaveText([...labels(4, 13), "T-14", "T-14"]);
  await expect(b.previous).toBeDisabled();
  await expect(b.pinned).toContainText("Player 40");
  await expect(b.ranking).toContainText("24 more between #14 and you");
  const fetched = requests.length;

  await b.next.click();
  await expect(b.range).toHaveText("Showing 16–30 of 100+");
  await expect(b.podium).toBeHidden();
  await expect(b.ranks).toHaveText(["T-14", "T-14", ...labels(18, 30)]);
  await expect(b.rows.first()).toContainText("Player 16");
  await expect(b.previous).toBeEnabled();
  await expect(b.ranking).toContainText("9 more between #30 and you");

  await b.next.click();
  await expect(b.range).toHaveText("Showing 31–45 of 100+");
  await expect(b.pinned).toHaveCount(0);
  const you = b.rows.filter({
    has: page.getByText("Player 40", { exact: true }),
  });
  await expect(you).toContainText("You");
  await expect(you).toHaveClass(/bg-brand-tint/);
  await expect(b.rows).toHaveCount(15);

  for (let i = 0; i < 4; i++) await b.next.click();
  await expect(b.range).toHaveText("Showing 91–100 of 100+");
  await expect(b.ranks).toHaveText(labels(91, 100));
  await expect(b.next).toBeDisabled();
  await expect(b.pinned).toContainText("Player 40");
  await expect(b.ranking).toContainText("50 more between you and #91");
  // The pinned row sits above the page it does not belong to.
  await expect(b.ranking.locator("ol").first()).toHaveAttribute(
    "aria-label",
    "Your rank",
  );

  await b.previous.click();
  await expect(b.range).toHaveText("Showing 76–90 of 100+");
  expect(requests).toHaveLength(fetched);

  await page.getByRole("button", { name: "This month" }).click();
  await expect(page).toHaveURL(/\/leaderboard\/month$/);
  await expect(b.range).toHaveText("Showing 1–15 of 20");
  await expect(b.podium).toBeVisible();
  await expect(b.previous).toBeDisabled();
  await expect(b.pinned).toHaveCount(0);
});

test("shows the student's podium place and pins it on later pages", async ({
  page,
  signInAs,
}) => {
  await mockPoints(page, { weekly: entries({ count: 31, you: 2 }) });
  await signInAs("user");
  await openThisWeek(page);
  const b = board(page);

  await expect(b.range).toHaveText("Showing 1–15 of 31");
  await expect(b.pinned).toHaveCount(0);
  await expect(
    page
      .locator("section", { has: b.podium })
      .getByText("You", { exact: true }),
  ).toBeVisible();

  await b.next.click();
  await expect(b.range).toHaveText("Showing 16–30 of 31");
  await expect(b.pinned).toContainText("Player 2");
  await expect(b.ranking).toContainText("13 more between you and #16");

  await b.next.click();
  await expect(b.range).toHaveText("Showing 31 of 31");
  await expect(b.ranks).toHaveText(["31"]);
});

test("hides the page controls when every student fits on one page", async ({
  page,
}) => {
  await mockPoints(page, { weekly: entries({ count: 12 }) });
  await openThisWeek(page);
  const b = board(page);

  await expect(b.range).toHaveText("Showing 1–12 of 12");
  await expect(b.ranks).toHaveText(labels(4, 12));
  await expect(b.pages).toHaveCount(0);
  await expect(b.pinned).toHaveCount(0);
});
