import { expect, test } from "../fixtures";
import { serviceClient } from "../support/supabase";

test("Portfolio and Profile group repeated bets by market and side", async ({
  page,
  signInAs,
  seedMarket,
  seedBet,
  apiAs,
}) => {
  await signInAs("user");
  await page.goto("/profile");
  const portfolio = page.getByRole("region", { name: "Portfolio" });
  const count = portfolio.getByText("Open positions").locator("+ dd");
  const rows = portfolio.getByRole("listitem");
  await expect(portfolio.getByText("No positions yet.")).toBeVisible();
  await expect(count).toHaveText("0");

  const markets = [];
  for (let i = 1; i <= 4; i++) {
    const market = await seedMarket();
    await seedBet(market, { role: "user", side: "YES", amount: i * 10 });
    markets.push(market);
    if (i === 2) {
      await page.reload();
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText(market.title);
    }
  }
  const repeated = markets[0];
  await seedBet(repeated, { role: "user", side: "YES", amount: 7 });
  await seedBet(repeated, { role: "user", side: "NO", amount: 6 });
  const recentMarkets = [repeated, markets[3], markets[2]];
  await serviceClient()
    .from("markets")
    .update({ status: "admin_review" })
    .eq("id", markets[3].id)
    .throwOnError();
  const settlement = await apiAs(
    "super_admin",
    "POST",
    `/api/admin/markets/${markets[3].id}/resolve`,
    { outcome: "YES" },
  );
  expect(settlement.status).toBe(200);
  await page.reload();
  await expect(count).toHaveText("3");
  await expect(rows).toHaveCount(3);
  for (const [i, market] of recentMarkets.entries()) {
    await expect(rows.nth(i)).toContainText(market.title);
  }
  await expect(rows.first()).toContainText(/YES\s*17.*NO\s*6/);
  await expect(
    rows.first().getByRole("img", { name: "Tartan Coin" }),
  ).toHaveCount(2);
  await expect(rows.nth(1)).toContainText(/YES\s*40/);
  // A frontend preview can still be connected to the older portfolio API.
  await page.route("**/api/portfolio", async (route) => {
    const response = await route.fetch();
    const positions = await response.json();
    for (const position of positions) {
      delete position.market_title;
      delete position.market_status;
    }
    await route.fulfill({ response, json: positions });
  });
  await page.reload();
  await expect(count).toHaveText("3");
  await expect(rows).toHaveCount(3);
  for (const [i, market] of recentMarkets.entries()) {
    await expect(rows.nth(i)).toContainText(market.title);
  }
  await portfolio.getByRole("link", { name: "View portfolio" }).click();
  await expect(page).toHaveURL(/\/portfolio$/);
  const positionRows = page.locator("#positions").getByRole("link");
  await expect(positionRows).toHaveCount(4);
  const groupedRow = positionRows.filter({ hasText: repeated.title });
  await expect(groupedRow).toHaveCount(1);
  await expect(groupedRow).toContainText(/YES\s*17.*NO\s*6/);
  // The five-entry preview also includes settlement entries. Expand the
  // ledger before checking that repeated bets remain separate transactions.
  const history = page.locator("#transactions");
  await history.getByRole("button", { name: "Show more", exact: true }).click();
  await expect(history.getByText("Bet Placed", { exact: true })).toHaveCount(6);
});

test("badge choices persist, recover from a failed swap and affect only their track", async ({
  page,
  signInAs,
  seedMarket,
  setBalance,
  apiAs,
}) => {
  await seedMarket({ creatorRole: "user" });
  await setBalance("user", 8000);
  const previous =
    (await apiAs("user", "GET", "/api/auth/me")).body.equipped_badges ?? {};
  await apiAs("user", "PATCH", "/api/auth/profile", { equipped_badges: {} });
  try {
    await signInAs("user");
    await page.goto("/profile");
    const badges = page.getByRole("region", { name: "Equipped badges" });
    await expect(badges.getByRole("button")).toHaveText([
      "Steel Baron",
      "Oracle",
      "Architect",
      "Degen",
      "Whale",
    ]);
    await expect(
      badges.getByRole("button", { name: /empty, choose badge/ }),
    ).toHaveCount(5);
    const architect = badges.getByRole("button", { name: /^Architect,/ });
    const steel = badges.getByRole("button", { name: /^Steel Baron,/ });
    const dialog = page.getByRole("dialog");
    await architect.click();
    await dialog
      .getByRole("button", { name: "Market Maker", exact: true })
      .click();
    await expect(architect).toHaveAccessibleName(
      "Architect, Market Maker, choose badge",
    );
    await expect(architect).toBeFocused();

    // Tab back through Oracle to Steel Baron from the restored Architect slot.
    await page.keyboard.press("Shift+Tab");
    await expect(
      badges.getByRole("button", { name: /^Oracle,/ }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(steel).toBeFocused();
    await steel.press("Enter");
    await expect(dialog).toHaveAccessibleName("Choose a Steel Baron badge");
    await dialog
      .getByRole("button", { name: "Mill Apprentice", exact: true })
      .click();
    await expect(steel).toBeFocused();
    await steel.press("Enter");
    await expect(
      dialog.getByRole("button", { name: "Mill Apprentice" }),
    ).toHaveCount(0);
    const upgrade = dialog.getByRole("button", {
      name: "Steelworker",
      exact: true,
    });
    await expect(upgrade.locator("[data-badge-art]")).toHaveAttribute(
      "data-badge-art",
      "girder",
    );
    await page.keyboard.press("Escape");
    await expect(steel).toBeFocused();
    await expect(steel).toHaveAccessibleName(
      "Steel Baron, Mill Apprentice, choose badge",
    );

    await steel.click();
    await page.route(
      "**/api/auth/profile",
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await upgrade.click();
    await expect(dialog.getByRole("alert")).toContainText("Could not save");
    await expect(
      dialog.getByRole("button", { name: "Mill Apprentice" }),
    ).toHaveCount(0);
    let releaseRetry!: () => void;
    const retryGate = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    await page.route(
      "**/api/auth/profile",
      async (route) => {
        await retryGate;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await dialog.getByRole("button", { name: "Retry" }).click();
      const saving = dialog.getByRole("status");
      await expect(saving).toHaveText("Saving...");
      await expect(saving.locator("+ button")).toHaveText("Unequip");
    } finally {
      releaseRetry();
    }
    await expect(
      dialog.getByRole("button", { name: "Mill Apprentice" }),
    ).toBeEnabled();
    await expect(upgrade).toHaveCount(0);
    await expect(dialog.getByRole("heading")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(steel).toBeFocused();
    await page.reload();
    await expect(steel).toHaveAccessibleName(
      "Steel Baron, Steelworker, choose badge",
    );
    await expect(steel.locator("[data-badge-art]")).toHaveAttribute(
      "data-badge-art",
      "girder",
    );
    await page.goto("/rewards");
    await expect(
      page.getByRole("button", { name: /Steelworker/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.goto("/profile");
    await steel.click();
    await expect(
      dialog.getByRole("button", { name: "Mill Apprentice" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Unequip" }).click();
    await expect(steel).toBeFocused();
    await expect(steel).toHaveAccessibleName(
      "Steel Baron, empty, choose badge",
    );
    await expect(architect).toHaveAccessibleName(
      "Architect, Market Maker, choose badge",
    );
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      equipped_badges: previous,
    });
  }
});

test("the Equipped badges header links to Rewards", async ({
  page,
  signInAs,
}) => {
  await page.route("**/api/rewards", async (route) => {
    const response = await route.fetch();
    const rewards = await response.json();
    rewards.tracks.find(
      (t: { track: string }) => t.track === "oracle",
    ).current_tier = 0;
    await route.fulfill({ response, json: rewards });
  });
  await signInAs("user");
  await page.goto("/profile");
  await page.getByRole("button", { name: /^Oracle,/ }).click();
  const dialog = page.getByRole("dialog", { name: "Choose an Oracle badge" });
  await expect(dialog.getByText(/No other unlocked badges/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "View Rewards" })).toHaveCount(
    0,
  );
  await dialog.getByRole("button", { name: "Close badge picker" }).click();
  await page
    .getByRole("region", { name: "Equipped badges" })
    .getByRole("link", { name: "View Rewards" })
    .click();
  await expect(page).toHaveURL(/\/rewards$/);
});
