import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { fillToSettings } from "../support/market-wizard";

// Named topics in picker order; "All" is a browse filter, never a choice.
const TOPICS = [
  "Buggy",
  "Academics",
  "Greek Life",
  "Sports",
  "Carnival",
  "Clubs",
  "Events",
  "Dining",
];

const picker = (page: Page) => page.getByRole("group", { name: "Categories" });
const chip = (page: Page, name: string) =>
  picker(page).getByRole("button", { name, exact: true });

/** Submits the Create Market wizard and returns the market the API created. */
async function submitMarket(page: Page, marketIds: string[]) {
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/markets",
  );
  await page.getByRole("button", { name: "Submit for Review" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const market = await response.json();
  marketIds.push(market.id);
  return market as { id: string; categories: string[] };
}

test("Create Market offers only named topics, none selected", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/markets/create");
  await fillToSettings(page);
  await expect(picker(page)).toContainText("Categories (optional)");
  await expect(picker(page).getByRole("button")).toHaveText(TOPICS);
  await expect(picker(page).locator('[aria-pressed="true"]')).toHaveCount(0);
});

test("a creator's selected topics become the market's categories", async ({
  page,
  signInAs,
  testData,
}) => {
  await signInAs("user");
  await page.goto("/markets/create");
  await fillToSettings(page, {
    title: `Will topic market ${randomUUID().slice(0, 8)} save?`,
  });
  for (const name of ["Buggy", "Carnival"]) {
    await chip(page, name).click();
    await expect(chip(page, name)).toHaveAttribute("aria-pressed", "true");
  }
  const market = await submitMarket(page, testData.marketIds);
  expect(market.categories).toEqual(["Buggy", "Carnival"]);
});

for (const path of ["untouched", "cleared"] as const) {
  test(`a market created with the topic picker ${path} is listed only under All`, async ({
    page,
    signInAs,
    apiAs,
    seedMarket,
    testData,
  }) => {
    // Shows that the Buggy filter's results have loaded before checking that
    // the uncategorized market is missing from them.
    const buggy = await seedMarket({ categories: ["Buggy"] });
    const title = `Will market ${randomUUID().slice(0, 8)} list without a topic?`;

    await signInAs("user");
    await page.goto("/markets/create");
    await fillToSettings(page, { title });
    if (path === "cleared") {
      for (const name of ["Buggy", "Carnival"]) await chip(page, name).click();
      await expect(picker(page).locator('[aria-pressed="true"]')).toHaveCount(
        2,
      );
      for (const name of ["Buggy", "Carnival"]) await chip(page, name).click();
    }
    await expect(picker(page).locator('[aria-pressed="true"]')).toHaveCount(0);
    const market = await submitMarket(page, testData.marketIds);
    expect(market.categories).toEqual(["All"]);

    const review = await apiAs(
      "admin",
      "POST",
      `/api/admin/markets/${market.id}/review`,
      { action: "approve" },
    );
    expect(review.status).toBe(200);

    await page.goto("/markets");
    const filter = page.getByTestId("category-filter");
    const openMarkets = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: /^Open Markets/ }) });
    const card = openMarkets.getByRole("link", { name: title });
    await expect(
      filter.getByRole("button", { name: "All", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(card).toBeVisible();
    // No topic badge on the card.
    for (const topic of TOPICS) await expect(card).not.toContainText(topic);

    await filter.getByRole("button", { name: "Buggy", exact: true }).click();
    await expect(
      openMarkets.getByRole("link", { name: buggy.title }),
    ).toBeVisible();
    await expect(card).toHaveCount(0);

    await filter.getByRole("button", { name: "All", exact: true }).click();
    await expect(card).toBeVisible();
  });
}

test("a reviewer can clear every topic on approval", async ({
  page,
  seedMarket,
  signInAs,
  apiAs,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    categories: ["Greek Life", "Dining"],
  });
  await signInAs("admin");
  await page.goto(`/admin/review?marketId=${market.id}`);
  for (const name of ["Greek Life", "Dining"]) {
    await expect(chip(page, name)).toHaveAttribute("aria-pressed", "true");
    await chip(page, name).click();
  }
  await expect(picker(page).getByRole("button")).toHaveText(TOPICS);
  await expect(picker(page).locator('[aria-pressed="true"]')).toHaveCount(0);
  await page
    .getByRole("button", { name: "Approve Market", exact: true })
    .click();
  await expect
    .poll(async () => {
      const result = await apiAs("admin", "GET", `/api/markets/${market.id}`);
      return [result.body.status, result.body.categories];
    })
    .toEqual(["open", ["All"]]);
});
