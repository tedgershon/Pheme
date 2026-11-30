import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/leaderboard");
describePage("/leaderboard/[[...filters]]");

/** Answers the points board with nothing unless `respond` returns rows. */
async function routePoints(
  page: Page,
  respond: (params: URLSearchParams) => unknown[] = () => [],
) {
  await page.route("**/api/leaderboard/points?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    await route.fulfill({ json: respond(params) });
  });
}

async function pickTopic(page: Page, topic: string) {
  await page.getByRole("button", { name: /^Category:/ }).click();
  await page.getByRole("menuitemradio", { name: topic, exact: true }).click();
}

function bettor(id: string, name: string, extra: Record<string, unknown>) {
  return {
    id,
    display_name: name,
    andrew_id: id,
    avatar_url: null,
    equipped_badges: {},
    ...extra,
  };
}

test("hot streaks show running wins and shared ranks", async ({ page }) => {
  await routePoints(page);
  await page.route("**/api/leaderboard/win-streaks?*", (route) =>
    route.fulfill({
      json: ["Ada", "Lin"].map((name) =>
        bettor(name.toLowerCase(), name, {
          rank: 1,
          current_streak: 3,
          longest_streak: 5,
        }),
      ),
    }),
  );
  await page.goto("/leaderboard");
  const streaks = page.getByRole("region", { name: "Hot streaks" });
  await expect(streaks.getByText("Ada")).toBeVisible();
  await expect(streaks.getByText("Lin")).toBeVisible();
  await expect(streaks.getByText("wins", { exact: true })).toHaveCount(2);
  await expect(streaks.getByText("Best 5")).toHaveCount(2);
});

test("points filters stay available with no results and load the selected standings", async ({
  page,
}) => {
  await routePoints(page, (params) =>
    params.get("period") === "all_time" &&
    params.get("category") === "Greek Life"
      ? [
          bettor("first", "First bettor", { rank: 1, points: 10 }),
          bettor("second", "Second bettor", { rank: 1, points: 10 }),
        ]
      : [],
  );
  await page.goto("/leaderboard");
  await expect(page.getByRole("group", { name: "Period" })).toBeVisible();
  await expect(
    page.getByText("No calls have resolved this week"),
  ).toBeVisible();
  await page.getByRole("button", { name: "All time" }).click();
  await pickTopic(page, "Greek Life");
  await expect(page.getByText("First bettor")).toBeVisible();
  await expect(page.getByText("Second bettor")).toBeVisible();
  // Points are signed and end in "pts", never with the coin.
  await expect(page.getByText("+10", { exact: true })).toHaveCount(2);
  await pickTopic(page, "All topics");
  await expect(page.getByText("No calls have resolved yet")).toBeVisible();
});

test("the climbers rail follows the period and topic", async ({ page }) => {
  await routePoints(page);
  const requests: string[] = [];
  await page.route("**/api/leaderboard/climbers?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params.get("period") ?? "");
    const matches =
      params.get("period") === "monthly" && params.get("category") === "Dining";
    await route.fulfill({
      json: matches
        ? [
            bettor("bettor", "Climbing bettor", {
              starting_rank: 5,
              current_rank: 2,
              places_gained: 3,
            }),
          ]
        : [],
    });
  });
  await page.goto("/leaderboard");
  const climbers = page.getByRole("region", { name: "Top climbers" });
  await expect(climbers.getByText(/Nobody has moved up yet/)).toBeVisible();
  // All time has no climbers: the rail keeps showing this week and says so.
  await page.getByRole("button", { name: "All time" }).click();
  await expect(climbers.getByText(/Showing this week/)).toBeVisible();
  await page.getByRole("button", { name: "This month" }).click();
  await pickTopic(page, "Dining");
  await expect(climbers.getByText("Climbing bettor")).toBeVisible();
  await expect(climbers.getByText("#5 → #2")).toBeVisible();
  expect(requests).not.toContain("all_time");
});
