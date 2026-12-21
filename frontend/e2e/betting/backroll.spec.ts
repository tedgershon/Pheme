// A backroll refunds every bet placed after its cutoff, the submitting
// admin's own included (#228). The admin's open pages show the refund without
// a reload: the navbar balance and the market's Recent activity, and back on
// Portfolio, Positions and Transaction History. After a refused backroll the
// same refresh runs (error-toasts/admin.spec.ts, MARKET_ALREADY_BACKROLLED).

import type { Page } from "@playwright/test";
import { expect, test } from "../controls/market-states";
import { actAndAwaitResponse } from "../error-toasts/helpers";

const BACKROLL = {
  method: "POST",
  path: /^\/api\/admin\/markets\/[^/]+\/backroll$/,
};

const coinBalance = (page: Page, amount: number) =>
  page.getByRole("link", {
    name: `Coin balance: ${amount.toLocaleString("en-US")} Tartan Coins`,
  });

/** Marks the page; a reload would clear the mark. */
const markPage = (page: Page) =>
  page.evaluate(() => {
    (window as Window & { notReloaded?: boolean }).notReloaded = true;
  });
const stillMarked = (page: Page) =>
  page.evaluate(
    () => (window as Window & { notReloaded?: boolean }).notReloaded === true,
  );

test("a backroll of the admin's own bet updates their open pages without a reload", async ({
  page,
  signInAs,
  marketIn,
  getBalance,
}) => {
  const market = await marketIn("open", {
    creator: "user",
    bettors: ["admin"],
  });
  const before = await getBalance("admin");
  await signInAs("admin");
  await page.goto("/portfolio");
  const held = page
    .locator("#positions")
    .getByRole("link", { name: new RegExp(market.title) });
  const ledgerRows = page
    .locator("#transactions")
    .getByText(new RegExp(`^${market.title} · `));
  await expect(held).toBeVisible();
  await expect(ledgerRows).toHaveCount(1);
  await markPage(page);

  // Portfolio and the market page now share one cache. Positions render only
  // after the page has fetched them, so the page is hydrated. The first visit
  // to a market page can take a while to compile on `next dev`.
  await held.click();
  await expect(page).toHaveURL(new RegExp(`/markets/${market.slug}$`), {
    timeout: 20_000,
  });
  await expect(page.getByRole("heading", { name: market.title })).toBeVisible();
  const activity = page.locator("section", {
    has: page.getByRole("heading", { name: "Recent activity" }),
  });
  await expect(activity.getByText("You", { exact: true })).toBeVisible();
  await expect(coinBalance(page, before)).toBeVisible();

  const cutoff = page.getByLabel("Cutoff Date/Time");
  const execute = page.getByRole("button", {
    name: "Execute Backroll",
    exact: true,
  });
  // An input filled before hydration loses the change, so retry until it sticks.
  await expect(async () => {
    await cutoff.fill("");
    await cutoff.fill("2026-01-01T12:00");
    await expect(execute).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  await execute.click();
  await expect(page.getByText("Confirm Backroll")).toBeVisible();
  // The confirmation renders before the page content, so its button is first.
  const response = await actAndAwaitResponse(page, BACKROLL, () =>
    execute.first().click(),
  );
  expect(response.status()).toBe(200);
  await expect(
    page.getByText(
      "Backroll complete: 1 bet(s) cancelled, 10 Tartan Coin(s) refunded.",
    ),
  ).toBeVisible();

  await expect(coinBalance(page, before + 10)).toBeVisible();
  await expect(activity.getByText("No activity yet.")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/portfolio$/);
  await expect(held).toHaveCount(0);
  // The bet placement and, newest first, its refund.
  await expect(ledgerRows).toHaveCount(2);
  await expect(
    ledgerRows.first().locator("xpath=preceding-sibling::p"),
  ).toHaveText("Payout");
  expect(await stillMarked(page)).toBe(true);
  expect(await getBalance("admin")).toBe(before + 10);
});
