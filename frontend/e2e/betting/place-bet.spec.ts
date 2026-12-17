// A bet placed from the market page: what the bettor sees, and what the API
// and database hold afterwards. Messages for refused bets are in
// error-toasts/bets.spec.ts.

import type { Page } from "@playwright/test";
import { actAndAwaitResponse } from "../error-toasts/helpers";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";

const BET = { method: "POST", path: /^\/api\/markets\/[^/]+\/bets$/ };

const coinBalance = (page: Page, amount: number) =>
  page.getByRole("link", {
    name: `Coin balance: ${amount.toLocaleString("en-US")} Tartan Coins`,
  });

const yesPool = (page: Page) =>
  page
    .locator("dt", { hasText: "Yes Pool" })
    .locator("xpath=./following-sibling::dd[1]");

test("a YES bet updates the balance and pool and is stored", async ({
  page,
  signInAs,
  seedMarket,
  getBalance,
  apiAs,
}) => {
  const market = await seedMarket({ status: "open", creatorRole: "admin" });
  const before = await getBalance("user");
  await signInAs("user");
  await page.goto(`/markets/${market.slug}`);
  await expect(page.getByRole("heading", { name: market.title })).toBeVisible();
  await expect(coinBalance(page, before)).toBeVisible();
  await expect(yesPool(page)).toHaveText("0");

  const response = await actAndAwaitResponse(page, BET, async () => {
    await page.getByPlaceholder("Amount").fill("25");
    await page.getByRole("button", { name: /^Yes/ }).click();
  });
  expect(response.status()).toBe(201);

  await expect(page.getByText("Placed 25 on YES!")).toBeVisible();
  await expect(coinBalance(page, before - 25)).toBeVisible();
  await expect(yesPool(page)).toHaveText("25");

  // The stored balance and the market's public bet list, then a fresh page
  // load, which shows only what the server holds.
  expect(await getBalance("user")).toBe(before - 25);
  const bets = await apiAs("anon", "GET", `/api/markets/${market.id}/bets`);
  expect(bets.status).toBe(200);
  expect(bets.body).toEqual([
    expect.objectContaining({
      user_id: ROLE_IDS.user,
      side: "YES",
      amount: 25,
    }),
  ]);
  await page.reload();
  await expect(coinBalance(page, before - 25)).toBeVisible();
  await expect(yesPool(page)).toHaveText("25");
});
