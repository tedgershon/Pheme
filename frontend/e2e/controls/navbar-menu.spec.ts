// AUTHZ_MATRIX.md §6b: below the `lg` breakpoint the page links and the
// account status (visit streak, coin balance, role-preview toggle) move into a
// menu, so the navbar fits a phone (#204).

import type { Page } from "@playwright/test";
import { type Caller, expect, test } from "../fixtures";
import { describeControl, expectCell } from "./matrix";

const CALLERS: readonly Caller[] = ["anon", "user", "admin", "super_admin"];
const PHONE = { width: 390, height: 844 };

const banner = (page: Page) => page.getByRole("banner");
const menuButton = (page: Page) =>
  banner(page).getByRole("button", { name: "Menu", exact: true });
const pageLink = (page: Page, name: string) =>
  banner(page).getByRole("link", { name, exact: true });

/** Opens `path` as the caller and waits for the menu button to hydrate. */
async function openShell(
  page: Page,
  signInAs: (role: Exclude<Caller, "anon">) => Promise<void>,
  caller: Caller,
  path = "/",
) {
  if (caller !== "anon") await signInAs(caller);
  await page.goto(path);
  await expect(menuButton(page)).toBeVisible();
}

/** Clicks the menu button until its panel shows (handlers attach at hydration). */
async function openMenu(page: Page) {
  await expect(async () => {
    if ((await menuButton(page).getAttribute("aria-expanded")) !== "true") {
      await menuButton(page).click();
    }
    await expect(pageLink(page, "Markets")).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

async function expectClosed(page: Page) {
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(pageLink(page, "Markets")).toHaveCount(0);
}

describeControl("6b", "Navigation menu", () => {
  for (const caller of CALLERS) {
    test(`${caller} → visible below lg, hidden from lg up`, async ({
      page,
      signInAs,
    }) => {
      await page.setViewportSize(PHONE);
      await openShell(page, signInAs, caller);
      await expectCell("visible", menuButton(page));
      await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");

      await page.setViewportSize({ width: 1024, height: 800 });
      await expect(pageLink(page, "Markets")).toBeVisible();
      await expectCell("hidden", menuButton(page));
    });
  }

  for (const caller of ["anon", "user", "admin"] as const) {
    test(`${caller} → the navbar fits without sideways scrolling`, async ({
      page,
      signInAs,
    }) => {
      await page.setViewportSize(PHONE);
      await openShell(page, signInAs, caller);
      for (const width of [320, 360, 390, 414, 768, 1023, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
      }
    });
  }

  test("anon → the menu holds only the page links", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(PHONE);
    await openShell(page, signInAs, "anon");
    await openMenu(page);
    for (const name of ["Markets", "Resolutions", "Leaderboard"]) {
      await expect(pageLink(page, name)).toBeVisible();
    }
    await expect(
      banner(page).getByRole("link", { name: "Sign In", exact: true }),
    ).toBeVisible();
    await expectCell(
      "hidden",
      banner(page).getByRole("link", { name: /^Coin balance:/ }),
      banner(page).getByRole("img", { name: /-day visit streak$/ }),
    );
  });

  test("user → the menu marks the current page and holds the account status", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(PHONE);
    await openShell(page, signInAs, "user", "/leaderboard");
    // Out of the bar until the menu opens.
    const coin = banner(page).getByRole("link", { name: /^Coin balance:/ });
    await expectCell("hidden", coin);

    await openMenu(page);
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(pageLink(page, "Leaderboard")).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const name of ["Markets", "Resolutions"]) {
      await expect(pageLink(page, name)).not.toHaveAttribute("aria-current");
    }
    await expect(coin).toBeVisible();
    await expect(coin).toHaveAttribute("href", "/portfolio");
    await expect(
      banner(page).getByRole("img", { name: /^[1-9]\d*-day visit streak$/ }),
    ).toBeVisible();
  });

  test("user → Escape and a click outside close the menu", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(PHONE);
    await openShell(page, signInAs, "user");

    await openMenu(page);
    await page.keyboard.press("Escape");
    await expectClosed(page);
    await expect(menuButton(page)).toBeFocused();

    // A heading, not a link: the menu must close without a navigation.
    await openMenu(page);
    await page.getByRole("heading", { name: "Popular Markets" }).click();
    await expectClosed(page);
    await expect(page).toHaveURL(/\/$/);
  });

  test("user → following a page link navigates and closes the menu", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(PHONE);
    await openShell(page, signInAs, "user");
    await openMenu(page);
    await pageLink(page, "Markets").click();
    await expect(page).toHaveURL(/\/markets$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Markets" }),
    ).toBeVisible();
    await expectClosed(page);
  });

  test("admin → View as user in the menu switches the preview", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(PHONE);
    await openShell(page, signInAs, "admin");
    await openMenu(page);
    const toggle = banner(page).getByRole("button", {
      name: "View as user",
      exact: true,
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  test("user → the notification list fits a 320px screen", async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openShell(page, signInAs, "user");
    const bell = banner(page).getByRole("button", {
      name: /^Notifications(, \d+ unread)?$/,
    });
    const heading = banner(page).getByText("Notifications", { exact: true });
    await expect(async () => {
      if (!(await heading.isVisible())) await bell.click();
      await expect(heading).toBeVisible({ timeout: 1_000 });
    }).toPass();
    // The heading's row, then the list itself.
    const box = await heading.locator("xpath=../..").boundingBox();
    if (!box) throw new Error("notification list has no box");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  });
});
