import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/leaderboard");

test("points filters remain available with no bets and load the selected standings", async ({
  page,
}) => {
  await page.route("**/api/leaderboard/points?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const matches =
      params.get("period") === "all_time" &&
      params.get("category") === "Greek Life";
    await route.fulfill({
      json: matches
        ? [
            {
              id: "first",
              display_name: "First bettor",
              andrew_id: "first",
              rank: 1,
              points: 10,
              avatar_url: null,
              equipped_badges: {},
            },
            {
              id: "second",
              display_name: "Second bettor",
              andrew_id: "second",
              rank: 1,
              points: 10,
              avatar_url: null,
              equipped_badges: {},
            },
          ]
        : [],
    });
  });
  await page.goto("/leaderboard");
  await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);
  await page.getByRole("button", { name: "Points", exact: true }).click();
  await expect(
    page.getByText("No settled bets match these filters."),
  ).toBeVisible();
  await page.getByRole("button", { name: "All time" }).click();
  await page.getByRole("button", { name: "Greek Life" }).click();
  await expect(page.getByText("First bettor")).toBeVisible();
  await expect(page.getByText("Second bettor")).toBeVisible();
  await expect(page.getByText("1", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(
    page.getByText("No settled bets match these filters."),
  ).toBeVisible();
});

test("top climbers show rank movement for the chosen period and category", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/api/leaderboard/climbers?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params.get("period") ?? "");
    const matches =
      params.get("period") === "monthly" && params.get("category") === "Dining";
    await route.fulfill({
      json: matches
        ? [
            {
              id: "bettor",
              display_name: "Climbing bettor",
              andrew_id: "bettor",
              starting_rank: 5,
              current_rank: 2,
              places_gained: 3,
              avatar_url: null,
              equipped_badges: {},
            },
          ]
        : [],
    });
  });
  await page.goto("/leaderboard");
  await page.getByRole("button", { name: "Points", exact: true }).click();
  await page.getByRole("button", { name: "All time" }).click();
  await page.getByRole("button", { name: "Top climbers" }).click();
  await expect(page.getByRole("button", { name: "This week" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "All time" })).toHaveCount(0);
  await expect(
    page.getByText("No one gained places for these filters."),
  ).toBeVisible();
  await page.getByRole("button", { name: "This month" }).click();
  await page.getByRole("button", { name: "Dining" }).click();
  await expect(page.getByText("+3 places")).toBeVisible();
  await expect(page.getByText("Rank 5 → 2")).toBeVisible();
  expect(requests).not.toContain("all_time");
  await page.getByRole("button", { name: "Net worth" }).click();
  await expect(page.getByRole("group", { name: "Category" })).toHaveCount(0);
});
