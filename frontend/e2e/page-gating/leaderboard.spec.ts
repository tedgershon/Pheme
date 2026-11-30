import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/leaderboard");

test("win streaks show current wins and shared ranks without period or category filters", async ({
  page,
}) => {
  await page.route("**/api/leaderboard/win-streaks", (route) =>
    route.fulfill({
      json: ["Ada", "Lin"].map((name) => ({
        id: name,
        display_name: name,
        andrew_id: name.toLowerCase(),
        rank: 1,
        current_streak: 3,
        longest_streak: 5,
        avatar_url: null,
        equipped_badges: {},
      })),
    }),
  );
  await page.goto("/leaderboard");
  await page.getByRole("button", { name: "Win streaks" }).click();
  await expect(page.getByText("3 wins", { exact: true })).toHaveCount(2);
  await expect(page.getByText("1", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("group", { name: "Period" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
});

test("profit filters remain available with no bets and load the selected standings", async ({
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
  await page.getByRole("button", { name: "Profit", exact: true }).click();
  await expect(
    page.getByText("No settled bets match these filters."),
  ).toBeVisible();
  await page.getByRole("button", { name: "All time" }).click();
  const category = page.getByRole("combobox", { name: "Category" });
  await expect(category).toHaveValue("All");
  await category.selectOption("Greek Life");
  await expect(page.getByText("First bettor")).toBeVisible();
  await expect(page.getByText("Second bettor")).toBeVisible();
  await expect(page.getByText("1", { exact: true })).toHaveCount(2);
  await category.selectOption("All");
  await expect(
    page.getByText("No settled bets match these filters."),
  ).toBeVisible();
});

test("climbers show rank movement for the chosen period and category", async ({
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
  await page.getByRole("button", { name: "Profit", exact: true }).click();
  await page.getByRole("button", { name: "All time" }).click();
  await page.getByRole("button", { name: "Climbers" }).click();
  await expect(page.getByRole("button", { name: "This week" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "All time" })).toHaveCount(0);
  await expect(
    page.getByText("No one gained places for these filters."),
  ).toBeVisible();
  await page.getByRole("button", { name: "This month" }).click();
  await page.getByRole("combobox", { name: "Category" }).selectOption("Dining");
  await expect(page.getByText("+3 places")).toBeVisible();
  await expect(page.getByText("Rank 5 → 2")).toBeVisible();
  expect(requests).not.toContain("all_time");
  await page.getByRole("button", { name: "Total" }).click();
  await expect(page.getByRole("combobox", { name: "Category" })).toHaveCount(0);
});
