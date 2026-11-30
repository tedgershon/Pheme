// Helpers for /admin/resolve, where each queued market is a collapsed row
// until its toggle is selected.

import { expect, type Page } from "@playwright/test";

export const resolveCard = (page: Page, marketId: string) =>
  page.locator(`#resolve-${marketId}`);

/** The row's toggle: the button whose name starts with the market title. */
export const resolveToggle = (page: Page, marketId: string, title: string) =>
  resolveCard(page, marketId).getByRole("button", { name: title });

/**
 * Expands the market's row and returns its card. Clicks before hydration are
 * lost, so the click is retried until the toggle reports it is expanded.
 */
export async function openResolveCard(
  page: Page,
  marketId: string,
  title: string,
) {
  const toggle = resolveToggle(page, marketId, title);
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
    await expect(toggle).toHaveAttribute("aria-expanded", "true", {
      timeout: 1_000,
    });
  }).toPass();
  return resolveCard(page, marketId);
}
