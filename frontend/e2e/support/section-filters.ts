// The filter icon and pop-up that Positions and Transaction History share, and
// the Markets one, which applies a choice at once (#169).

import { expect, type Page } from "@playwright/test";

export type FilterSection = "positions" | "transactions";

/** The section's filter icon. Its name also counts the filters in effect. */
export function filterButton(page: Page, section: FilterSection) {
  return page.getByRole("button", {
    name: new RegExp(`^Filter ${section}(, \\d+ active)?$`),
  });
}

export function filterPopup(page: Page, section: FilterSection) {
  return page.getByRole("dialog", { name: `Filter ${section}`, exact: true });
}

/** Clicks until the pop-up appears: handlers attach at hydration. */
export async function openFilters(page: Page, section: FilterSection) {
  const popup = filterPopup(page, section);
  await expect(async () => {
    if (!(await popup.isVisible())) await filterButton(page, section).click();
    await expect(popup).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return popup;
}

/** Chooses the options by name and the sort by label, then applies them. */
export async function applyFilters(
  page: Page,
  section: FilterSection,
  {
    choices = [],
    sort,
  }: { choices?: [group: string, option: string][]; sort?: string },
) {
  const popup = await openFilters(page, section);
  for (const [group, option] of choices) {
    await popup
      .getByRole("group", { name: group, exact: true })
      .getByRole("button", { name: option, exact: true })
      .click();
  }
  if (sort) await popup.getByLabel("Sort by").selectOption(sort);
  await popup.getByRole("button", { name: "Apply" }).click();
  await expect(popup).toHaveCount(0);
}

/** Markets' filter icon, whose name and icon give the order in effect. */
export function marketsFilterButton(page: Page) {
  return page.getByRole("button", { name: /^Filter markets(: .+)?$/ });
}

export async function openMarketsFilter(page: Page) {
  const panel = page.getByRole("dialog", {
    name: "Filter markets",
    exact: true,
  });
  await expect(async () => {
    if (!(await panel.isVisible())) await marketsFilterButton(page).click();
    await expect(panel).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return panel;
}
