// Filters for positions and Transaction History on Portfolio (#169).

import { expect, type SeededMarket, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import {
  applyFilters,
  filterButton,
  openFilters,
} from "../support/section-filters";
import { serviceClient } from "../support/supabase";

const titles = (markets: SeededMarket[]) =>
  markets.map((market) => new RegExp(market.title));

test("positions filter by topic, status and order, and the profile preview does not", async ({
  page,
  signInAs,
  seedMarket,
  seedBet,
}) => {
  const db = serviceClient();
  const bettingOn = async (
    title: string,
    amount: number,
    fields: Record<string, unknown>,
    after?: Record<string, unknown>,
  ) => {
    const market = await seedMarket({
      title: `${title} held market`,
      categories: ["Sports"],
      ...fields,
    });
    await seedBet(market, { role: "user", side: "YES", amount });
    if (after) {
      await db.from("markets").update(after).eq("id", market.id).throwOnError();
    }
    return market;
  };
  // Oldest bet first. The whole market's pool sets the order, not the stake.
  const disputed = await bettingOn(
    "Disputed",
    5,
    { no_pool_total: 500 },
    { status: "disputed" },
  );
  const settled = await bettingOn(
    "Settled",
    6,
    { no_pool_total: 900 },
    { status: "resolved", resolved_outcome: "AMBIGUOUS" },
  );
  const small = await bettingOn("Small", 50, {});
  const dining = [];
  for (const name of ["Breakfast", "Lunch", "Dinner"]) {
    dining.push(await bettingOn(name, 7, { categories: ["Dining"] }));
  }

  await signInAs("user");
  // The preview ignores filters, including any left in its URL.
  await page.goto("/profile?topic=sports&sort=pool-high");
  const profile = page.getByRole("region", { name: "Portfolio" });
  const rows = profile.getByRole("listitem");
  const openCount = profile.getByText("Open positions").locator("+ dd");
  await expect(rows).toContainText(titles([dining[2], dining[1], dining[0]]));
  await expect(openCount).toHaveText("5");
  await expect(filterButton(page, "positions")).toHaveCount(0);
  await profile.getByRole("link", { name: "View portfolio" }).click();
  await expect(page).toHaveURL(/\/portfolio$/);

  const positions = page.locator("#positions");
  const held = positions.getByRole("link");
  await expect(held).toHaveCount(6);
  await applyFilters(page, "positions", {
    choices: [
      ["Topic", "Sports"],
      ["Position status", "Open"],
    ],
    sort: "Yes % · highest first",
  });
  await expect(held).toContainText(titles([small, disputed]));
  await applyFilters(page, "positions", { sort: "Pool size · high to low" });
  await expect(page).toHaveURL(
    /\/portfolio\?topic=sports&status=open&sort=pool-high$/,
  );
  await expect(held).toContainText(titles([disputed, small]));
  await expect(positions.getByRole("heading")).toHaveText("Positions2 of 6");
  await expect(page.getByText("Across 6 positions")).toBeVisible();

  await applyFilters(page, "positions", {
    choices: [["Position status", "Closed"]],
  });
  await expect(held).toContainText(titles([settled]));
  await applyFilters(page, "positions", { choices: [["Topic", "Buggy"]] });
  await expect(held).toHaveCount(0);
  await expect(
    positions.getByText("No positions match these filters."),
  ).toBeVisible();
  await positions
    .getByRole("button", { name: "Clear filters for positions" })
    .click();
  await expect(held).toHaveCount(6);
  await expect(page).toHaveURL(/\/portfolio$/);
});

test("transactions filter by type and date across the whole ledger", async ({
  page,
  signInAs,
  seedMarket,
  seedBet,
  resetDailyClaim,
  setBalance,
  apiAs,
}) => {
  // Placing 50 bets takes much of the default timeout on CI.
  test.slow();
  // A claim followed by enough bets to push it off the first 50 rows.
  await setBalance("user", 500);
  await resetDailyClaim("user");
  const claim = await apiAs("user", "POST", "/api/auth/claim-daily");
  expect(claim.status).toBe(200);
  const market = await seedMarket();
  for (let i = 0; i < 50; i++) {
    await seedBet(market, { role: "user", side: "YES", amount: 1 });
  }
  const eastern = (instant: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(
      new Date(instant),
    );
  const { data: rows } = await serviceClient()
    .from("transactions")
    .select("created_at")
    .eq("user_id", ROLE_IDS.user)
    .eq("transaction_type", "daily_claim")
    .throwOnError();
  const claimed = rows?.[0].created_at;
  const claimDay = eastern(claimed);
  const dayBefore = eastern(
    new Date(new Date(claimed).getTime() - 86_400_000).toISOString(),
  );

  await signInAs("user");
  await page.goto("/portfolio?status=open");
  const history = page.locator("#transactions");
  const bets = history.getByText("Bet Placed", { exact: true });
  const claims = history.getByText("Daily Claim", { exact: true });
  const none = history.getByText("No transactions match these filters.");
  await expect(bets).toHaveCount(50);
  await expect(history.getByText(market.title)).toHaveCount(50);
  await expect(claims).toHaveCount(0);

  await applyFilters(page, "transactions", { choices: [["Type", "Claims"]] });
  await expect(claims).toHaveCount(1);
  await expect(bets).toHaveCount(0);

  const submitDates = async (from: string, to: string) => {
    const popup = await openFilters(page, "transactions");
    await popup.getByLabel("From").fill(from);
    await popup.getByLabel("To").fill(to);
    await popup.getByRole("button", { name: "Apply" }).click();
    return popup;
  };
  const setDates = async (from: string, to: string) => {
    // Let the pop-up finish closing, or the next fill lands in this one.
    await expect(await submitDates(from, to)).toHaveCount(0);
  };
  // Either bound alone, both days included, then a range without the claim.
  for (const [from, to] of [
    [claimDay, claimDay],
    [claimDay, ""],
    ["", claimDay],
  ]) {
    await setDates(from, to);
    await expect(claims).toHaveCount(1);
  }
  await setDates(dayBefore, dayBefore);
  await expect(none).toBeVisible();

  const popup = await submitDates(claimDay, dayBefore);
  await expect(popup.getByRole("alert")).toHaveText(
    "The end date must be on or after the start date.",
  );
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(filterButton(page, "transactions")).toHaveAccessibleName(
    "Filter transactions, 3 active",
  );

  // Clearing one section's filter leaves the other's alone.
  await page
    .getByRole("button", { name: "Clear filters for transactions" })
    .click();
  await expect(bets).toHaveCount(50);
  await expect(filterButton(page, "positions")).toHaveAccessibleName(
    "Filter positions, 1 active",
  );
  await expect(page).toHaveURL(/\/portfolio\?status=open$/);
});
