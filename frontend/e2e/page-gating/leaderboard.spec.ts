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
