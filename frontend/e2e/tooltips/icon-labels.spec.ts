// Hover and keyboard-focus labels on icon-only controls (#149). A label is
// visual only: each control keeps its own accessible name, Escape hides the
// label without activating the control, and a touch tap performs the action
// without showing it.
//
// Hover and focus handlers attach at hydration, so each helper retries until
// the label appears.

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

const tooltip = (page: Page) => page.locator('[data-slot="tooltip"]');
const banner = (page: Page) => page.getByRole("banner");
const bell = (page: Page) =>
  banner(page).getByRole("button", { name: /^Notifications(, \d+ unread)?$/ });
const accountMenu = (page: Page) =>
  banner(page).getByRole("button", { name: "Account menu", exact: true });
const coinBalance = (page: Page) =>
  banner(page).getByRole("link", {
    name: /^Coin balance: [\d,]+ Tartan Coins$/,
  });
const previewToggle = (page: Page) =>
  banner(page).getByRole("button", { name: "View as user", exact: true });
// The open notification list's own heading. The label is portaled outside the
// banner, so it never matches this.
const notificationList = (page: Page) =>
  banner(page).getByText("Notifications", { exact: true });
const notificationRow = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ hasText: title });
const deleteButton = (row: Locator) =>
  row.getByRole("button", { name: "Delete notification", exact: true });

/** Somewhere on the page body, away from every labelled control. */
async function movePointerAway(page: Page) {
  await page.mouse.move(8, 400);
}

async function hoverUntilLabel(page: Page, control: Locator, label: string) {
  await expect(async () => {
    await movePointerAway(page);
    await control.hover();
    await expect(tooltip(page)).toHaveText(label, { timeout: 1_500 });
  }).toPass();
}

/** Reaches the control with Tab, so it has keyboard (`:focus-visible`) focus. */
async function tabUntilLabel(page: Page, control: Locator, label: string) {
  await movePointerAway(page);
  await expect(async () => {
    await control.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused({ timeout: 500 });
    await expect(tooltip(page)).toHaveText(label, { timeout: 1_500 });
  }).toPass();
}

/** The label opens after a hover delay; wait past it before saying it is absent. */
async function expectNoLabel(page: Page) {
  await page.waitForTimeout(1_200);
  await expect(tooltip(page)).toHaveCount(0);
}

/**
 * Starts counting labels added to the page. The click that follows a tap
 * closes a label that a tap opened, so looking afterwards (`expectNoLabel`)
 * cannot see a label that flashed. Read the count with the returned function.
 */
async function watchLabels(page: Page) {
  type Watched = Window & { __labelsSeen?: { count: number } };
  await page.evaluate(() => {
    const seen = { count: 0 };
    (window as Watched).__labelsSeen = seen;
    new MutationObserver(() => {
      if (document.querySelector('[data-slot="tooltip"]')) seen.count++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () =>
    page.evaluate(() => (window as Watched).__labelsSeen?.count ?? -1);
}

async function expectNamedOnce(control: Locator, name: string | RegExp) {
  await expect(control).toHaveAccessibleName(name);
  // No native title or description to repeat the label.
  await expect(control).not.toHaveAttribute("title");
  await expect(control).not.toHaveAttribute("aria-describedby");
}

/** A market id in the metadata makes the row a link, as most rows are. */
async function seedNotification(title: string) {
  const { data, error } = await serviceClient()
    .from("notifications")
    .insert({
      user_id: ROLE_IDS.user,
      type: "system",
      title,
      body: "Seeded by the tooltip browser tests.",
      metadata: { market_id: crypto.randomUUID() },
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not seed a notification: ${error.message}`);
  return data.id as string;
}

async function deleteNotification(id: string) {
  await serviceClient().from("notifications").delete().eq("id", id);
}

async function openNotifications(page: Page, open: () => Promise<void>) {
  await expect(async () => {
    if (!(await notificationList(page).isVisible())) await open();
    await expect(notificationList(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test.describe("navbar icon labels", () => {
  test("the streak shows its day count on hover and keyboard focus", async ({
    page,
    signInAs,
  }) => {
    await signInAs("user");
    await page.goto("/");
    const streak = banner(page).getByRole("img", {
      name: /^[1-9]\d*-day visit streak$/,
    });
    const label = `${await streak.innerText()}-day visit streak`;
    await hoverUntilLabel(page, streak, label);
    await expectNamedOnce(streak, label);
    await tabUntilLabel(page, streak, label);
    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await expect(streak).toBeFocused();
  });

  test("the coin balance, avatar and bell show their labels on hover and keep their names; the bell's stays open under the pointer", async ({
    page,
    signInAs,
  }) => {
    await signInAs("user");
    await page.goto("/");

    // The bell is last, so its label is still open for the pointer test below.
    for (const [control, label, name] of [
      [
        coinBalance(page),
        "Coin balance",
        /^Coin balance: [\d,]+ Tartan Coins$/,
      ],
      [accountMenu(page), "Account menu", "Account menu"],
      [bell(page), "Notifications", /^Notifications(, \d+ unread)?$/],
    ] as const) {
      await hoverUntilLabel(page, control, label);
      await expect(tooltip(page)).toHaveCount(1);
      await expectNamedOnce(control, name);
    }

    // The pointer can move from the control onto its label without closing it.
    const box = await tooltip(page).boundingBox();
    if (!box) throw new Error("the label has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
      steps: 8,
    });
    await page.waitForTimeout(300);
    await expect(tooltip(page)).toHaveText("Notifications");

    await movePointerAway(page);
    await expect(tooltip(page)).toHaveCount(0);
  });

  test("the bell's label opens on keyboard focus; Escape hides it and Enter still opens the list", async ({
    page,
    signInAs,
  }) => {
    await signInAs("user");
    await page.goto("/");
    await tabUntilLabel(page, bell(page), "Notifications");

    await page.keyboard.press("Escape");
    await expect(tooltip(page)).toHaveCount(0);
    await expect(bell(page)).toBeFocused();
    await expect(notificationList(page)).toHaveCount(0);

    await page.keyboard.press("Enter");
    await expect(notificationList(page)).toBeVisible();
    // The label stays away while its list is open.
    await bell(page).hover();
    await expectNoLabel(page);
  });

  // Which roles see the eye is checked per role in controls/global-nav.spec.ts
  // (§6b); the label does not depend on the role.
  test("the eye's label says what a click will do, under one name", async ({
    page,
    signInAs,
  }) => {
    await signInAs("admin");
    await page.goto("/");
    const toggle = previewToggle(page);

    await hoverUntilLabel(page, toggle, "View as user");
    await expectNamedOnce(toggle, "View as user");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await hoverUntilLabel(page, toggle, "Exit user preview");
    await expectNamedOnce(toggle, "View as user");

    // A dialog can also have a Close button.
    const closeBar = page
      .getByRole("region", { name: "User preview" })
      .getByRole("button", {
        name: "Close",
        exact: true,
      });
    await hoverUntilLabel(page, closeBar, "Close");
    await expectNamedOnce(closeBar, "Close");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("notification delete label", () => {
  test("hover and focus show it; Escape hides it without deleting; Enter deletes in place", async ({
    page,
    signInAs,
  }) => {
    const title = "E2E notification (tooltip, keyboard)";
    const id = await seedNotification(title);
    try {
      await signInAs("user");
      await page.goto("/");
      await openNotifications(page, () => bell(page).click());
      const row = notificationRow(page, title);
      const remove = deleteButton(row);
      await expect(remove).toBeVisible();

      await expect(row.getByRole("link")).toBeVisible();
      const url = page.url();

      await hoverUntilLabel(page, remove, "Delete notification");
      await expectNamedOnce(remove, "Delete notification");
      // A press on the label does nothing: the list stays open, the row's
      // link is not followed and the row is kept.
      const box = await tooltip(page).boundingBox();
      if (!box) throw new Error("the label has no box");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
        steps: 8,
      });
      await page.mouse.down();
      await page.mouse.up();
      await expect(notificationList(page)).toBeVisible();
      await expect(row).toBeVisible();
      expect(page.url()).toBe(url);
      await movePointerAway(page);
      await expect(tooltip(page)).toHaveCount(0);

      await tabUntilLabel(page, remove, "Delete notification");
      await page.keyboard.press("Escape");
      await expect(tooltip(page)).toHaveCount(0);
      await expect(remove).toBeFocused();
      await expect(notificationList(page)).toBeVisible();
      await expect(row).toBeVisible();

      await page.keyboard.press("Enter");
      await expect(row).toHaveCount(0);
      expect(page.url()).toBe(url);
      const { data } = await serviceClient()
        .from("notifications")
        .select("id")
        .eq("id", id);
      expect(data).toHaveLength(0);
    } finally {
      await deleteNotification(id);
    }
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true });

    test("one tap deletes, and a tap never shows a label", async ({
      page,
      signInAs,
    }) => {
      const title = "E2E notification (tooltip, touch)";
      const id = await seedNotification(title);
      try {
        await signInAs("user");
        await page.goto("/");
        await openNotifications(page, () => bell(page).tap());
        const row = notificationRow(page, title);
        await expect(row).toBeVisible();

        // The bell's label is off while its list is open, and the delete
        // button is gone once tapped, so checking afterwards proves nothing.
        // Watch for a label during both taps instead.
        const labelsSeen = await watchLabels(page);
        const url = page.url();
        await deleteButton(row).tap();
        await expect(row).toHaveCount(0);
        expect(page.url()).toBe(url);
        await expect(notificationList(page)).toBeVisible();

        // The streak has no action, so a tap on it only focuses it.
        await banner(page)
          .getByRole("img", { name: /^[1-9]\d*-day visit streak$/ })
          .tap();
        await expectNoLabel(page);
        expect(await labelsSeen()).toBe(0);
      } finally {
        await deleteNotification(id);
      }
    });
  });
});
