// Sorting the Markets sections and the shared filter pop-up's Apply, Clear and
// Cancel (#169). Tie-breaking and percentages are covered in
// src/lib/__tests__/market-sort.test.ts; topics in filter-paths/markets.spec.ts.

import type { Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";
import {
  applyFilters,
  filterButton,
  filterPopup,
  openFilters,
} from "../support/section-filters";
import { serviceClient } from "../support/supabase";

const SORTS = {
  "pool-low": "Pool size · low to high",
  "pool-high": "Pool size · high to low",
  closing: "Closing date · earliest first",
  yes: "Yes % · highest first",
  no: "No % · highest first",
};

const section = (page: Page, name: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) }),
  });

async function expectOrder(page: Page, name: string, markets: SeededMarket[]) {
  await expect(
    section(page, name).getByRole("heading", { level: 3 }),
  ).toHaveText(markets.map((market) => market.title));
  await expect(
    section(page, name).getByRole("heading", { level: 2 }),
  ).toContainText(String(markets.length));
}

const expectUrl = (page: Page, path: string) =>
  expect
    .poll(() => {
      const { pathname, search } = new URL(page.url());
      return pathname + search;
    })
    .toBe(path);

test("each order applies within every section of a topic, from a shareable link", async ({
  page,
  context,
  seedMarket,
}) => {
  const now = Date.now();
  const inDays = (days: number) =>
    new Date(now + days * 86_400_000).toISOString();
  // Seeded one at a time, so the last is the newest.
  const seed = (
    title: string,
    yes: number,
    no: number,
    closesInDays: number,
    fields: Record<string, unknown> = {},
  ) =>
    seedMarket({
      title: `${title} sorted market`,
      categories: ["Sports"],
      yes_pool_total: yes,
      no_pool_total: no,
      close_at: inDays(closesInDays),
      ...fields,
    });
  const empty = await seed("Empty", 0, 0, 4);
  const legacy = await seed("Legacy", 0, 0, 5, { market_type: "multichoice" });
  await serviceClient()
    .from("market_options")
    .insert([
      { market_id: legacy.id, label: "Red", pool_total: 30, sort_order: 0 },
      { market_id: legacy.id, label: "Blue", pool_total: 40, sort_order: 1 },
    ])
    .throwOnError();
  const noOnly = await seed("No only", 0, 10, 3);
  const large = await seed("Large", 60, 40, 2);
  const tied = await seed("Tied", 60, 40, 2);
  const settled = { status: "resolved", resolved_outcome: "YES" };
  const oldSmall = await seed("Old small", 1, 2, -9, settled);
  const oldLarge = await seed("Old large", 200, 100, -2, settled);
  await seedMarket({
    title: "Elsewhere sorted market",
    categories: ["Dining"],
    yes_pool_total: 900,
  });

  const expectView = async (
    target: Page,
    open: SeededMarket[],
    closed: SeededMarket[],
  ) => {
    await expectOrder(target, "Open Markets", open);
    await expectOrder(target, "Closed Markets", closed);
    // Newest Markets keeps its own order.
    await expectNewest(target, [tied, large, noOnly]);
  };
  const expectNewest = (target: Page, markets: SeededMarket[]) =>
    expect(
      target
        .getByRole("region", { name: "Newest Markets" })
        .getByRole("heading", { level: 3 }),
    ).toHaveText(markets.map((market) => market.title));

  await page.goto("/markets/sports");
  const listed = [tied, large, noOnly, legacy, empty];
  await expectView(page, listed, [oldLarge, oldSmall]);

  const orders: [keyof typeof SORTS, SeededMarket[], SeededMarket[]][] = [
    ["pool-low", [empty, noOnly, legacy, tied, large], [oldSmall, oldLarge]],
    ["pool-high", [tied, large, legacy, noOnly, empty], [oldLarge, oldSmall]],
    ["closing", [tied, large, noOnly, empty, legacy], [oldSmall, oldLarge]],
    ["yes", [tied, large, noOnly, legacy, empty], [oldLarge, oldSmall]],
    ["no", [noOnly, tied, large, legacy, empty], [oldSmall, oldLarge]],
  ];
  for (const [sort, open, closed] of orders) {
    await applyFilters(page, "markets", { sort: SORTS[sort] });
    await expectUrl(page, `/markets/sports?sort=${sort}`);
    await expectView(page, open, closed);
    await expect(
      page.getByText(`Showing: Sports, ${SORTS[sort]}.`),
    ).toBeVisible();
  }

  const [, noOrder, noClosed] = orders[4];
  await page.goBack();
  await expectUrl(page, "/markets/sports?sort=yes");
  await expectOrder(page, "Open Markets", orders[3][1]);
  await page.goForward();
  await expectView(page, noOrder, noClosed);
  await page.reload();
  await expectView(page, noOrder, noClosed);
  const tab = await context.newPage();
  await tab.goto("/markets/sports?sort=no");
  await expectView(tab, noOrder, noClosed);
  await tab.close();

  // Changing the topic keeps the order.
  await applyFilters(page, "markets", { choices: [["Topic", "All"]] });
  await expectUrl(page, "/markets?sort=no");
  await expect(section(page, "Open Markets")).toContainText("Elsewhere");
});

test("unapplied choices are discarded and focus returns to the icon", async ({
  page,
}) => {
  await page.goto("/markets/sports?sort=yes");
  const button = filterButton(page, "markets");
  const popup = filterPopup(page, "markets");
  await expect(button).toHaveAccessibleName("Filter markets, 2 active");

  for (const leave of ["Escape", "Cancel"]) {
    await openFilters(page, "markets");
    const sports = popup.getByRole("button", { name: "Sports", exact: true });
    const sort = popup.getByLabel("Sort by");
    await expect(sports).toHaveAttribute("aria-pressed", "true");
    await expect(sort).toHaveValue("yes");
    await popup.getByRole("button", { name: "Dining", exact: true }).click();
    await sort.selectOption("no");
    if (leave === "Escape") await page.keyboard.press("Escape");
    else await popup.getByRole("button", { name: "Cancel" }).click();
    await expect(popup).toHaveCount(0);
    await expect(button).toBeFocused();
    await expectUrl(page, "/markets/sports?sort=yes");
  }

  // Keyboard only: open, choose a topic, then apply from the same form.
  await button.press("Enter");
  await popup
    .getByRole("button", { name: "Dining", exact: true })
    .press("Space");
  await popup.getByRole("button", { name: "Apply" }).press("Enter");
  await expect(button).toBeFocused();
  await expectUrl(page, "/markets/dining?sort=yes");

  await openFilters(page, "markets");
  await popup.getByRole("button", { name: "Clear" }).click();
  await expect(button).toBeFocused();
  await expect(button).toHaveAccessibleName("Filter markets");
  await expectUrl(page, "/markets");
});
