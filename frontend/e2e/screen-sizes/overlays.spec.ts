// Menus and dialogs on short screens (#204): on a phone held sideways, every
// control in an open menu or dialog can be scrolled fully into view. Each one
// is capped to the screen's height and scrolls inside instead of running past
// the top or bottom.

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import {
  filterPopup,
  openFilters,
  openMarketsSort,
} from "../support/section-filters";
import { type Device, SHORT_SCREENS } from "./devices";

const banner = (page: Page) => page.getByRole("banner");

/** Scrolls the control into view as a user could, then checks it is wholly on screen. */
async function expectReachable(device: Device, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) throw new Error("control has no box");
  const where = `on ${device.name} (${device.width}x${device.height})`;
  expect(box.y, `top ${where}`).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height, `bottom ${where}`).toBeLessThanOrEqual(
    device.height + 1,
  );
  expect(box.x, `left ${where}`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `right ${where}`).toBeLessThanOrEqual(
    device.width + 1,
  );
}

/** Clicks until `shown` appears: handlers attach at hydration. */
async function open(trigger: Locator, shown: Locator) {
  await expect(async () => {
    if (!(await shown.isVisible())) await trigger.click();
    await expect(shown).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test.describe.configure({ timeout: 5 * 60_000 });

test("navbar menus fit short screens", async ({ page, signInAs }) => {
  // The admin's account menu is the longest (Admin Panel).
  await signInAs("admin");
  // Keep the daily claim popup closed (its own test is below) by recording
  // that it already opened today, Eastern time.
  await page.addInitScript(() =>
    localStorage.setItem(
      "pheme:claim-popup",
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/New_York",
      }).format(new Date()),
    ),
  );
  for (const device of SHORT_SCREENS) {
    await page.setViewportSize(device);
    await page.goto("/leaderboard");

    const menu = banner(page).getByRole("button", {
      name: "Menu",
      exact: true,
    });
    const leaderboard = banner(page).getByRole("link", {
      name: "Leaderboard",
      exact: true,
    });
    await open(menu, leaderboard);
    await expectReachable(
      device,
      banner(page).getByRole("link", { name: /^Coin balance:/ }),
    );
    await expectReachable(device, leaderboard);
    await page.keyboard.press("Escape");

    const account = banner(page).getByRole("button", {
      name: "Account menu",
      exact: true,
    });
    const signOut = page.getByRole("button", { name: "Sign Out" });
    await open(account, signOut);
    await expectReachable(
      device,
      page.getByRole("link", { name: "Edit profile" }),
    );
    await expectReachable(device, signOut);
    await account.click();

    const bell = banner(page).getByRole("button", {
      name: /^Notifications(, \d+ unread)?$/,
    });
    const heading = banner(page).getByText("Notifications", { exact: true });
    await open(bell, heading);
    await expectReachable(device, heading);
    // The scrolling list under the heading row.
    await expectReachable(
      device,
      heading.locator("xpath=../following-sibling::div[last()]"),
    );
    await bell.click();

    const topics = page.getByRole("button", { name: /^Category:/ });
    const dining = page.getByRole("menuitemradio", { name: "Dining" });
    await open(topics, dining);
    await expectReachable(
      device,
      page.getByRole("menuitemradio", { name: "All" }),
    );
    await expectReachable(device, dining);
    await page.keyboard.press("Escape");
  }
});

test("the filter pop-ups fit short screens", async ({ page, signInAs }) => {
  await signInAs("user");
  for (const device of SHORT_SCREENS) {
    await page.setViewportSize(device);
    await page.goto("/portfolio");
    for (const section of ["positions", "transactions"] as const) {
      const popup = await openFilters(page, section);
      await expectReachable(
        device,
        popup.getByRole("button", { name: "Clear" }),
      );
      await expectReachable(
        device,
        section === "positions"
          ? popup.getByRole("combobox", { name: "Sort by" })
          : popup.getByLabel("To"),
      );
      await page.keyboard.press("Escape");
      await expect(filterPopup(page, section)).toHaveCount(0);
    }
    await page.goto("/markets");
    const markets = await openMarketsSort(page);
    await expectReachable(
      device,
      markets.getByRole("button", { name: "Yes / No" }),
    );
    await expectReachable(
      device,
      markets.getByRole("button", { name: "Clear" }),
    );
  }
});

test("the daily claim popup fits short screens", async ({
  page,
  signInAs,
  resetDailyClaim,
}) => {
  await resetDailyClaim("user");
  await signInAs("user");
  // The popup opens by itself once a day; forget that it already has.
  await page.addInitScript(() => localStorage.removeItem("pheme:claim-popup"));
  for (const device of SHORT_SCREENS) {
    await page.setViewportSize(device);
    await page.goto("/");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expectReachable(
      device,
      dialog.getByRole("button", { name: "Close" }),
    );
    await expectReachable(device, dialog.getByRole("button").last());
  }
});
