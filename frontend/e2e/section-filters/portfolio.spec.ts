// Filters for positions and Transaction History on Portfolio (#169).

import { expect, type SeededMarket, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import {
  applyFilters,
  clearFilters,
  filterButton,
  openFilters,
  selectFilter,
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
  // A preview of five, then all six on one page (#184).
  await expect(held).toHaveCount(5);
  await positions.getByRole("button", { name: "Show more" }).click();
  await expect(held).toHaveCount(6);
  await applyFilters(page, "positions", {
    selects: [
      ["Category", "Sports"],
      ["Sort by", "Yes % · highest first"],
    ],
    chips: [["Market status", "Open"]],
  });
  await expect(held).toContainText(titles([small, disputed]));
  await applyFilters(page, "positions", {
    selects: [["Sort by", "Size · largest pool first"]],
  });
  await expect(page).toHaveURL(
    /\/portfolio\?topic=sports&status=open&sort=pool-high$/,
  );
  await expect(held).toContainText(titles([disputed, small]));
  await expect(page.getByTestId("positions-count")).toHaveText(
    "2 of 6 positions",
  );
  await expect(page.getByText("Across 6 positions")).toBeVisible();

  await applyFilters(page, "positions", {
    chips: [["Market status", "Closed"]],
  });
  await expect(held).toContainText(titles([settled]));
  await applyFilters(page, "positions", { selects: [["Category", "Buggy"]] });
  await expect(held).toHaveCount(0);
  await expect(
    positions.getByText("No positions match these filters."),
  ).toBeVisible();
  await clearFilters(page, "positions");
  await expect(held).toHaveCount(6);
  await expect(page).toHaveURL(/\/portfolio$/);
});

test("positions choices apply at once, and Clear keeps the pop-up open", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/portfolio");
  const button = filterButton(page, "positions");
  const popup = await openFilters(page, "positions");
  const clear = popup.getByRole("button", { name: "Clear" });
  const category = popup.getByRole("combobox", { name: "Category" });
  const sort = popup.getByRole("combobox", { name: "Sort by" });
  await expect(popup.getByRole("button")).toHaveText([
    "Clear",
    "All",
    "Open",
    "Closed",
  ]);
  await expect(clear).toBeDisabled();
  await expect(category).toHaveText("All");
  await expect(sort).toHaveText("Most recent bet first");

  await expect(page.getByTestId("positions-count")).toBeVisible();
  const iconBox = await button.boundingBox();

  // Every order has an icon, the same as on Markets, with the default first.
  await sort.click();
  const options = page.getByRole("option");
  await expect(options).toHaveText([
    "Most recent bet first",
    "Size · largest pool first",
    "Size · smallest pool first",
    "Date · soonest closing first",
    "Date · latest closing first",
    "Y%Yes % · highest first",
    "N%No % · highest first",
  ]);
  for (const [i, icon] of [
    "history",
    "arrow-down-wide-narrow",
    "arrow-down-narrow-wide",
    "calendar-arrow-down",
    "calendar-arrow-up",
  ].entries()) {
    await expect(options.nth(i).locator(`svg.lucide-${icon}`)).toBeVisible();
  }
  // Escape closes the list but not the pop-up around it.
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(popup).toBeVisible();
  await expect(sort).toBeFocused();

  // By keyboard: All, then Buggy.
  await category.press("Enter");
  await expect(page.getByRole("option", { name: "All" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(category).toHaveText("Buggy");
  await expect(page).toHaveURL(/\/portfolio\?topic=buggy$/);
  await expect(category).toBeFocused();
  await popup.getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(/\?topic=buggy&status=open$/);
  // The icon, and so the pop-up, stays put while the count beside it changes.
  expect(await button.boundingBox()).toEqual(iconBox);
  await selectFilter(popup, "Sort by", "No % · highest first");
  await expect(page).toHaveURL(/\?topic=buggy&status=open&sort=no$/);
  await expect(button).toHaveAccessibleName("Filter positions, 3 active");

  await clear.click();
  await expect(page).toHaveURL(/\/portfolio$/);
  await expect(popup).toBeVisible();
  await expect(clear).toBeDisabled();
  await expect(category).toHaveText("All");
  await expect(sort).toHaveText("Most recent bet first");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(button).toBeFocused();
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
  const next = history.getByRole("button", { name: "Next transactions page" });
  await expect(bets).toHaveCount(5);
  // Pages of 15 (#184) reach the claim, which the first 50 rows never held.
  await history.getByRole("button", { name: "Show more" }).click();
  await expect(bets).toHaveCount(15);
  await expect(history.getByText(market.title)).toHaveCount(15);
  await expect(claims).toHaveCount(0);
  for (const shown of [2, 3, 4]) {
    await next.click();
    await expect(history.getByText(`Page ${shown}`)).toBeVisible();
  }
  await expect(bets).toHaveCount(5);
  await expect(claims).toHaveCount(1);

  // A filter goes back to the first page.
  await applyFilters(page, "transactions", { chips: [["Type", "Claims"]] });
  await expect(claims).toHaveCount(1);
  await expect(bets).toHaveCount(0);
  await expect(next).toHaveCount(0);

  // The pop-up stays open, and a date applies as soon as it is complete.
  const popup = await openFilters(page, "transactions");
  const type = popup.getByRole("group", { name: "Type" });
  await expect(type.getByRole("button")).toHaveText([
    "All",
    "Claims",
    "Markets",
    "Resolutions",
  ]);
  await type.getByRole("button", { name: "Resolutions" }).click();
  await expect(none).toBeVisible();
  await type.getByRole("button", { name: "Claims" }).click();
  await expect(claims).toHaveCount(1);
  const from = popup.getByLabel("From");
  const to = popup.getByLabel("To");
  const setDates = async (first: string, last: string) => {
    await from.fill("");
    await to.fill(last);
    await from.fill(first);
  };
  // Either bound alone, both days included, then a range without the claim.
  for (const [first, last, active] of [
    [claimDay, claimDay, 3],
    [claimDay, "", 2],
    ["", claimDay, 2],
  ] as const) {
    await setDates(first, last);
    await expect(filterButton(page, "transactions")).toHaveAccessibleName(
      `Filter transactions, ${active} active`,
    );
    await expect(claims).toHaveCount(1);
  }
  await setDates(dayBefore, dayBefore);
  await expect(none).toBeVisible();

  // Neither a range out of order nor a half-typed year changes the list.
  await from.fill(claimDay);
  const error = popup.getByRole("alert");
  await expect(error).toHaveText(
    "The end date must be on or after the start date.",
  );
  await expect(none).toBeVisible();
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === "/api/transactions") {
      asked.push(searchParams.get("start_date") ?? "");
    }
  });
  await popup.getByRole("button", { name: "Clear" }).click();
  await expect(error).toHaveCount(0);
  await expect(from).toHaveValue("");
  await expect(bets).toHaveCount(15);
  const [year, month, day] = claimDay.split("-");
  await from.pressSequentially(`${month}${day}${year}`);
  await expect(from).toHaveValue(claimDay);
  await expect.poll(() => asked.at(-1)).toBe(claimDay);
  expect(asked.filter((date) => date && date !== claimDay)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(filterButton(page, "transactions")).toHaveAccessibleName(
    "Filter transactions, 1 active",
  );

  // Clearing one section's filter leaves the other's alone.
  await clearFilters(page, "transactions");
  await expect(bets).toHaveCount(15);
  await expect(filterButton(page, "positions")).toHaveAccessibleName(
    "Filter positions, 1 active",
  );
  await expect(page).toHaveURL(/\/portfolio\?status=open$/);
});
