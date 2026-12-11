// The Markets sort panel after the topic chips, and discarding choices in the
// Positions pop-up (#169). Tie-breaking and percentages are covered in
// src/lib/__tests__/market-sort.test.ts; topics in filter-paths/markets.spec.ts.

import type { Locator, Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";
import {
  filterButton,
  marketsSortButton,
  openFilters,
  openMarketsSort,
} from "../support/section-filters";
import { serviceClient } from "../support/supabase";

/** Pressing each tile twice, left to right, gives these orders in turn. */
const STEPS = [
  {
    tile: 0,
    sort: "pool-high",
    label: "Size",
    order: "largest pool first",
    icon: "lucide-arrow-down-wide-narrow",
  },
  {
    tile: 0,
    sort: "pool-low",
    label: "Size",
    order: "smallest pool first",
    icon: "lucide-arrow-down-narrow-wide",
  },
  {
    tile: 1,
    sort: "closing-soon",
    label: "Date",
    order: "soonest closing first",
    icon: "lucide-calendar-arrow-down",
  },
  {
    tile: 1,
    sort: "closing-late",
    label: "Date",
    order: "latest closing first",
    icon: "lucide-calendar-arrow-up",
  },
  {
    tile: 2,
    sort: "yes",
    label: "Yes %",
    order: "highest Yes % first",
    icon: "Y%",
  },
  {
    tile: 2,
    sort: "no",
    label: "No %",
    order: "highest No % first",
    icon: "N%",
  },
];

const INACTIVE = [
  { label: "Size", icon: "lucide-arrow-up-down" },
  { label: "Date", icon: "lucide-calendar" },
  { label: "Yes / No", icon: "lucide-percent" },
];

/** A control shows `icon`: a Lucide class, or the text drawn in its place. */
async function expectIcon(control: Locator, icon: string) {
  if (icon.startsWith("lucide-")) {
    await expect(control.locator("svg")).toHaveClass(
      new RegExp(`(^| )${icon}( |$)`),
    );
  } else {
    await expect(control).toContainText(icon);
    await expect(control.locator("svg")).toHaveCount(0);
  }
}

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

  // In the order of STEPS.
  const orders: [SeededMarket[], SeededMarket[]][] = [
    [
      [tied, large, legacy, noOnly, empty],
      [oldLarge, oldSmall],
    ],
    [
      [empty, noOnly, legacy, tied, large],
      [oldSmall, oldLarge],
    ],
    [
      [tied, large, noOnly, empty, legacy],
      [oldSmall, oldLarge],
    ],
    [
      [legacy, empty, noOnly, tied, large],
      [oldLarge, oldSmall],
    ],
    [
      [tied, large, noOnly, legacy, empty],
      [oldLarge, oldSmall],
    ],
    [
      [noOnly, tied, large, legacy, empty],
      [oldSmall, oldLarge],
    ],
  ];
  const panel = await openMarketsSort(page);
  for (const [i, { tile, sort }] of STEPS.entries()) {
    await panel.locator("[aria-pressed]").nth(tile).click();
    await expectUrl(page, `/markets/sports?sort=${sort}`);
    await expectView(page, ...orders[i]);
  }
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  const [noOrder, noClosed] = orders[5];
  await page.goBack();
  await expectUrl(page, "/markets/sports?sort=yes");
  await expectOrder(page, "Open Markets", orders[4][0]);
  await page.goForward();
  await expectView(page, noOrder, noClosed);
  await page.reload();
  await expectView(page, noOrder, noClosed);
  const tab = await context.newPage();
  await tab.goto("/markets/sports?sort=no");
  await expectView(tab, noOrder, noClosed);
  await tab.close();

  // Changing the topic keeps the order.
  await page
    .getByTestId("category-filter")
    .getByRole("button", { name: "All", exact: true })
    .click();
  await expectUrl(page, "/markets?sort=no");
  await expect(section(page, "Open Markets")).toContainText("Elsewhere");
});

test("each tile alternates its two orders, and the icon shows the one in effect", async ({
  page,
}) => {
  await page.goto("/markets/sports");
  const button = marketsSortButton(page);
  const panel = await openMarketsSort(page);
  const tiles = panel.locator("[aria-pressed]");
  const clear = panel.getByRole("button", { name: "Clear" });
  const boxes = () =>
    tiles.evaluateAll((all) =>
      all.map((tile) => {
        const { x, y, width, height } = tile.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  // Every tile but `active` is neutral and shows its inactive label and icon.
  const expectInactive = async (active?: number) => {
    for (const [i, { label, icon }] of INACTIVE.entries()) {
      if (i === active) continue;
      await expect(tiles.nth(i)).toHaveAttribute("aria-pressed", "false");
      await expect(tiles.nth(i)).toHaveAccessibleName(label);
      await expectIcon(tiles.nth(i), icon);
    }
  };

  const expectUnsorted = async () => {
    await expect(button).toHaveAccessibleName("Sort markets");
    await expectIcon(button, "lucide-list-filter");
    await expect(tiles).toHaveCount(3);
    await expectInactive();
    await expect(clear).toBeDisabled();
  };
  await expectUnsorted();
  // The panel scales in, so measure once that has finished.
  await panel.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  );
  const before = await boxes();
  for (const { y, width, height } of before) {
    expect(y).toBeCloseTo(before[0].y, 1);
    expect(width).toBeCloseTo(before[0].width, 1);
    expect(height).toBeCloseTo(before[0].height, 1);
  }

  // Keyboard only: the panel stays open and the tile keeps the focus.
  for (const { tile, sort, label, order, icon } of STEPS) {
    const active = tiles.nth(tile);
    await expect(active).toHaveAccessibleDescription(new RegExp(`${order}$`));
    await active.press("Enter");
    await expectUrl(page, `/markets/sports?sort=${sort}`);
    await expect(active).toHaveAttribute("aria-pressed", "true");
    await expect(active).toHaveAccessibleName(`${label}, ${order}`);
    await expect(active).toBeFocused();
    await expectIcon(active, icon);
    await expectInactive(tile);
    await expect(button).toHaveAccessibleName(`Sort markets: ${order}`);
    await expectIcon(button, icon);
    expect(await boxes()).toEqual(before);
  }

  // A third press returns to the first order.
  await tiles.nth(2).click();
  await expectUrl(page, "/markets/sports?sort=yes");
  await tiles.nth(0).hover();
  await expect(page.locator('[data-slot="tooltip"]')).toHaveText(
    "Sort by largest pool first",
  );

  await clear.press("Enter");
  await expectUrl(page, "/markets/sports");
  await expectUnsorted();
  await expect(clear).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("Escape or Cancel discards unapplied positions filters", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/portfolio?topic=sports&sort=yes");
  const button = filterButton(page, "positions");
  for (const leave of ["Escape", "Cancel"]) {
    const popup = await openFilters(page, "positions");
    await expect(
      popup.getByRole("button", { name: "Sports", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const sort = popup.getByLabel("Sort by");
    await expect(sort).toHaveValue("yes");
    await popup.getByRole("button", { name: "Dining", exact: true }).click();
    await sort.selectOption("no");
    if (leave === "Escape") await page.keyboard.press("Escape");
    else await popup.getByRole("button", { name: "Cancel" }).click();
    await expect(popup).toHaveCount(0);
    await expect(button).toBeFocused();
    await expectUrl(page, "/portfolio?topic=sports&sort=yes");
  }
  const popup = await openFilters(page, "positions");
  await popup.getByRole("button", { name: "Clear" }).click();
  await expect(button).toBeFocused();
  await expectUrl(page, "/portfolio");
});
