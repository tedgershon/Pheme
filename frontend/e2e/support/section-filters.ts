// The filter pop-ups on Positions and Transaction History, and the Markets sort
// panel. Each applies a choice at once (#169).

import { expect, type Locator, type Page } from "@playwright/test";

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

/** Picks an option from one of the pop-up's drop-downs. */
export async function selectFilter(
  popup: Locator,
  label: string,
  option: string,
) {
  const select = popup.getByRole("combobox", { name: label, exact: true });
  await select.click();
  const list = popup.page().getByRole("listbox");
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(select).toContainText(option);
}

/** Makes the choices, which apply at once, then closes the pop-up. */
export async function applyFilters(
  page: Page,
  section: FilterSection,
  {
    chips = [],
    selects = [],
  }: {
    chips?: [group: string, option: string][];
    selects?: [label: string, option: string][];
  },
) {
  const popup = await openFilters(page, section);
  for (const [label, option] of selects) {
    await selectFilter(popup, label, option);
  }
  for (const [group, option] of chips) {
    const chip = popup
      .getByRole("group", { name: group, exact: true })
      .getByRole("button", { name: option, exact: true });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
  }
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
}

/** Restores the section's defaults from its pop-up. */
export async function clearFilters(page: Page, section: FilterSection) {
  const popup = await openFilters(page, section);
  await popup.getByRole("button", { name: "Clear" }).click();
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
}

/** Markets' sort icon, whose name and icon give the order in effect. */
export function marketsSortButton(page: Page) {
  return page.getByRole("button", { name: /^Sort markets(: .+)?$/ });
}

export async function openMarketsSort(page: Page) {
  const panel = page.getByRole("dialog", { name: "Sort markets", exact: true });
  await expect(async () => {
    if (!(await panel.isVisible())) await marketsSortButton(page).click();
    await expect(panel).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return panel;
}
