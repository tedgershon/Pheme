// Positions and Transaction History on Portfolio: a five-entry preview, then
// independent pages of 10 and 15 (#184). The ledger is served from a mock so a
// test can choose its length and fail one page; the server's own paging, ties
// included, is covered in backend/tests/test_transaction_filters.py, and the
// real ledger past its first 50 rows in section-filters/portfolio.spec.ts.

import type { Locator, Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import { applyFilters } from "../support/section-filters";

interface Ledger {
  count: number;
  /** The offset whose request fails. */
  failAt?: number;
}

/** Entry 1 is the newest; every 3 share an instant, as the API may return. */
function entries(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(count - index).padStart(12, "0")}`,
    user_id: ROLE_IDS.user,
    transaction_type: "bet_placement",
    amount: -1,
    market_id: "00000000-0000-4000-8000-000000000000",
    market_title: `Entry ${index + 1}`,
    created_at: new Date(
      Date.UTC(2026, 10, 30) - Math.floor(index / 3) * 60_000,
    ).toISOString(),
  }));
}

/** Serves the ledger by `limit` and `offset` and records each offset asked. */
async function mockLedger(page: Page, ledger: Ledger) {
  const offsets: number[] = [];
  await page.route("**/api/transactions?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const limit = Number(params.get("limit"));
    const offset = Number(params.get("offset"));
    offsets.push(offset);
    if (offset === ledger.failAt) {
      return route.fulfill({
        status: 503,
        json: { detail: { code: "INTERNAL_ERROR", message: "Unavailable" } },
      });
    }
    return route.fulfill({
      json: {
        rows: entries(ledger.count).slice(offset, offset + limit),
        total: ledger.count,
      },
    });
  });
  return offsets;
}

function sectionControls(section: Locator, noun: string) {
  const pages = section.getByRole("navigation", { name: `${noun} pages` });
  return {
    toggle: section.getByRole("button", { name: /^Show (more|less)$/ }),
    pages,
    number: (n: number) =>
      pages.getByRole("button", { name: `Page ${n}`, exact: true }),
  };
}

const entryTitles = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Entry ${from + i}`);

test("each section previews five, then pages on its own", async ({
  page,
  signInAs,
  seedMarket,
  seedBet,
  setBalance,
}) => {
  await setBalance("user", 1000);
  const markets: SeededMarket[] = [];
  for (const letter of "ABCDEFGHIJK") {
    const market = await seedMarket({ title: `Paged market ${letter}` });
    await seedBet(market, { role: "user", side: "YES", amount: 1 });
    markets.push(market);
  }
  // Two more bets on C, the latest of all, put it first with both sides.
  await seedBet(markets[2], { role: "user", side: "NO", amount: 2 });
  await seedBet(markets[2], { role: "user", side: "YES", amount: 3 });
  const newestFirst = [markets[2], ...markets.toReversed()].filter(
    (market, index) => index === 0 || market !== markets[2],
  );
  const asked = await mockLedger(page, { count: 61 });

  await signInAs("user");
  await page.goto("/portfolio");
  const positions = page.locator("#positions");
  const held = positions.getByRole("link");
  const pos = sectionControls(positions, "positions");
  const history = page.locator("#transactions");
  const rows = history.getByText(/^Entry \d+ · /);
  const tx = sectionControls(history, "transactions");

  await expect(held).toHaveCount(5);
  await expect(held).toContainText(
    newestFirst.slice(0, 5).map((market) => market.title),
  );
  await expect(rows).toHaveCount(5);
  for (const { toggle, pages } of [pos, tx]) {
    await expect(toggle).toHaveText("Show more");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(pages).toHaveCount(0);
  }

  // Positions: 10 markets, then the eleventh; C keeps both of its sides.
  await pos.toggle.click();
  await expect(pos.toggle).toHaveText("Show less");
  await expect(held).toHaveCount(10);
  await expect(held.first()).toContainText(`${markets[2].title}YES4`);
  await expect(held.first()).toContainText("NO2");
  await expect(pos.number(1)).toHaveAttribute("aria-current", "page");
  await pos.number(2).click();
  await expect(held).toHaveText([new RegExp(markets[0].title)]);
  await expect(pos.number(2)).toHaveAttribute("aria-current", "page");
  await expect(pos.number(2)).toBeFocused();
  // Totals still count the whole account.
  await expect(page.getByTestId("positions-count")).toHaveText("11 positions");
  await expect(page.getByText("Across 11 positions")).toBeVisible();
  await expect(rows).toHaveCount(5);

  // Transactions: four full pages, then the 61st entry.
  await tx.toggle.click();
  await expect(rows).toHaveCount(15);
  await expect(tx.number(1)).toHaveAttribute("aria-current", "page");
  const seen = [...(await rows.allTextContents())];
  for (const shown of [2, 3, 4, 5]) {
    await tx.number(shown).click();
    await expect(tx.number(shown)).toHaveAttribute("aria-current", "page");
    await expect(rows.first()).toContainText(`Entry ${(shown - 1) * 15 + 1} `);
    seen.push(...(await rows.allTextContents()));
  }
  expect(seen.map((row) => row.split(" · ")[0])).toEqual(entryTitles(1, 61));
  await expect(rows).toHaveCount(1);
  await expect(tx.number(5)).toBeFocused();
  // Paging one section left the other where it was.
  await expect(held).toHaveText([new RegExp(markets[0].title)]);
  await pos.number(1).click();
  await expect(held).toHaveCount(10);
  await expect(rows).toHaveText([/^Entry 61 · /]);

  // A positions filter sends only Positions back to its first page.
  await pos.number(2).click();
  await expect(pos.number(2)).toHaveAttribute("aria-current", "page");
  await applyFilters(page, "positions", {
    selects: [["Sort by", "Size · smallest pool first"]],
  });
  await expect(pos.number(1)).toHaveAttribute("aria-current", "page");
  await expect(tx.number(5)).toHaveAttribute("aria-current", "page");
  // ...and a transactions filter sends only Transactions back.
  await applyFilters(page, "transactions", { chips: [["Type", "Markets"]] });
  await expect(tx.number(1)).toHaveAttribute("aria-current", "page");
  await expect(rows).toHaveCount(15);
  await expect(pos.number(1)).toHaveAttribute("aria-current", "page");
  expect(asked.at(-1)).toBe(0);

  // Show less returns to the preview; expanding again starts on page one.
  await tx.number(2).click();
  await expect(tx.number(2)).toHaveAttribute("aria-current", "page");
  await tx.toggle.click();
  await expect(tx.toggle).toHaveText("Show more");
  await expect(tx.toggle).toHaveAttribute("aria-expanded", "false");
  await expect(rows).toHaveCount(5);
  await expect(tx.pages).toHaveCount(0);
  await tx.toggle.click();
  await expect(tx.number(1)).toHaveAttribute("aria-current", "page");
  await expect(rows.first()).toContainText("Entry 1 ");
  await pos.toggle.click();
  await expect(held).toHaveCount(5);
  await expect(pos.pages).toHaveCount(0);
  // The section anchors still lead to each section.
  await page.goto("/portfolio#transactions");
  await expect(history).toBeInViewport();
});

test("a full last page, a single page, an empty list and a failed page", async ({
  page,
  signInAs,
}) => {
  const ledger: Ledger = { count: 60 };
  await mockLedger(page, ledger);
  await signInAs("user");
  await page.goto("/portfolio");
  const positions = page.locator("#positions");
  const history = page.locator("#transactions");
  const rows = history.getByText(/^Entry \d+ · /);
  const tx = sectionControls(history, "transactions");

  // No positions: nothing to expand.
  await expect(positions.getByText("No positions yet.")).toBeVisible();
  await expect(positions.getByRole("button", { name: /^Show/ })).toHaveCount(0);

  // 60 entries end on a full fourth page with no Next.
  await tx.toggle.click();
  for (const shown of [2, 3, 4]) {
    await tx.number(shown).click();
    await expect(tx.number(shown)).toHaveAttribute("aria-current", "page");
  }
  await expect(rows).toHaveCount(15);
  await expect(rows.last()).toContainText("Entry 60 ");

  // A page that fails says so, unlike the end of history, and can be retried.
  ledger.failAt = 30;
  await page.goto("/portfolio");
  await tx.toggle.click();
  await tx.number(3).click();
  const failed = history.getByRole("alert");
  await expect(failed).toContainText(
    "Page 3 of your transactions could not load.",
  );
  await expect(rows).toHaveCount(0);
  await expect(tx.number(3)).toHaveAttribute("aria-current", "page");
  await expect(tx.number(1)).toBeEnabled();
  await expect(history.getByText("No more transactions.")).toHaveCount(0);
  ledger.failAt = undefined;
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(rows.first()).toContainText("Entry 31 ");
  await expect(failed).toHaveCount(0);
  await expect(tx.number(4)).toBeEnabled();

  // Twelve entries fit one page: Show more, but no page controls.
  ledger.count = 12;
  await page.goto("/portfolio");
  await tx.toggle.click();
  await expect(rows).toHaveCount(12);
  await expect(tx.toggle).toHaveText("Show less");
  await expect(tx.pages).toHaveCount(0);

  // Five fit the preview: no toggle at all.
  ledger.count = 5;
  await page.goto("/portfolio");
  await expect(rows).toHaveCount(5);
  await expect(tx.toggle).toHaveCount(0);

  ledger.count = 0;
  await page.goto("/portfolio");
  await expect(history.getByText("No transactions yet.")).toBeVisible();
  await expect(tx.toggle).toHaveCount(0);
});
