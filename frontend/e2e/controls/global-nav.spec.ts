// AUTHZ_MATRIX.md §6b: the navigation shell, per role. "anon" is the
// signed-out browser (the demo shell). Each test waits for a control that only
// the expected shell renders, so a `hidden` assertion cannot pass early.

import type { Page } from "@playwright/test";
import { type Caller, expect, test } from "../fixtures";
import { type ControlCell, describeControl, expectCell } from "./matrix";

const CALLERS: readonly Caller[] = ["anon", "user", "admin", "super_admin"];

const signIn = (page: Page) =>
  page.getByRole("banner").getByRole("link", { name: "Sign In", exact: true });
const accountMenu = (page: Page) =>
  page.getByRole("button", { name: "Account menu" });
const bell = (page: Page) =>
  page.getByRole("button", { name: /^Notifications(, \d+ unread)?$/ });

/** Opens "/" as the caller and waits for the shell that caller should get. */
async function openShell(
  page: Page,
  signInAs: (role: Exclude<Caller, "anon">) => Promise<void>,
  caller: Caller,
) {
  if (caller !== "anon") await signInAs(caller);
  await page.goto("/");
  await expect(
    caller === "anon" ? signIn(page) : accountMenu(page),
  ).toBeVisible();
}

function shellCases(
  cells: Record<Caller, ControlCell>,
  control: (page: Page) => ReturnType<Page["locator"]>,
) {
  for (const caller of CALLERS) {
    test(`${caller} → ${cells[caller]}`, async ({ page, signInAs }) => {
      await openShell(page, signInAs, caller);
      await expectCell(cells[caller], control(page));
    });
  }
}

describeControl("6b", "Sign In button", () => {
  shellCases(
    { anon: "visible", user: "hidden", admin: "hidden", super_admin: "hidden" },
    signIn,
  );
});

describeControl("6b", "Profile dropdown", () => {
  shellCases(
    {
      anon: "hidden",
      user: "visible",
      admin: "visible",
      super_admin: "visible",
    },
    accountMenu,
  );

  test("user → opens with Profile and Sign Out", async ({ page, signInAs }) => {
    await openShell(page, signInAs, "user");
    const profile = page.getByRole("link", { name: "Profile", exact: true });
    await expect(async () => {
      if (!(await profile.isVisible())) await accountMenu(page).click();
      await expect(profile).toBeVisible({ timeout: 1_000 });
    }).toPass();
    const dropdown = profile.locator("../..");
    await expect(dropdown.getByRole("link")).toHaveCount(4);
    await expect(dropdown.getByRole("link").first()).toHaveAccessibleName(
      "Edit profile",
    );
    await expect(dropdown.getByRole("link").first()).toHaveAttribute(
      "href",
      "/profile/edit",
    );
    await expect(dropdown.getByRole("link").nth(1)).toHaveText("Profile");
    await expect(dropdown.getByRole("link").nth(2)).toHaveText("Portfolio");
    await expect(dropdown.getByRole("link").nth(3)).toHaveText("Rewards");
    for (const path of ["/profile", "/portfolio", "/rewards"]) {
      await expect(dropdown.locator(`a[href="${path}"]`)).toBeVisible();
    }
    await expectCell(
      "visible",
      dropdown.getByRole("button", { name: "Sign Out" }),
    );
  });
});

describeControl("6b", "Notification bell", () => {
  shellCases(
    {
      anon: "hidden",
      user: "visible",
      admin: "visible",
      super_admin: "visible",
    },
    bell,
  );
});

describeControl("6b", '"Admin Panel" menu link', () => {
  // The link lives in the account dropdown; anon has no dropdown at all.
  test("anon → hidden", async ({ page, signInAs }) => {
    await openShell(page, signInAs, "anon");
    await expectCell(
      "hidden",
      accountMenu(page),
      page.getByRole("link", { name: "Admin Panel" }),
    );
  });

  const cells = { user: "hidden", admin: "visible", super_admin: "visible" };
  for (const [caller, cell] of Object.entries(cells) as [
    Exclude<Caller, "anon">,
    ControlCell,
  ][]) {
    test(`${caller} → ${cell} in the open account menu`, async ({
      page,
      signInAs,
    }) => {
      await openShell(page, signInAs, caller);
      // Profile is in every open menu, so it proves the menu rendered.
      const profile = page.getByRole("link", { name: "Profile", exact: true });
      await expect(async () => {
        if (!(await profile.isVisible())) await accountMenu(page).click();
        await expect(profile).toBeVisible({ timeout: 1_000 });
      }).toPass();
      const adminPanel = page.getByRole("link", { name: "Admin Panel" });
      await expectCell(cell, adminPanel);
      if (cell === "visible") {
        await expect(adminPanel).toHaveAttribute("href", "/admin");
      }
    });
  }
});

describeControl("6b", "Role-preview toggle", () => {
  // An eye icon in the header, immediately left of the bell. It renders from
  // the real role; what a preview hides and keeps is in role-preview.spec.ts.
  const toggle = (page: Page) =>
    page
      .getByRole("banner")
      .getByRole("button", { name: "View as user", exact: true });

  test("anon → hidden", async ({ page, signInAs }) => {
    await openShell(page, signInAs, "anon");
    await expectCell("hidden", toggle(page));
  });

  test("user → hidden", async ({ page, signInAs }) => {
    await openShell(page, signInAs, "user");
    await expect(bell(page)).toBeVisible();
    await expectCell("hidden", toggle(page));
    // Not in the account dropdown either.
    const profile = page.getByRole("link", { name: "Profile", exact: true });
    await expect(async () => {
      if (!(await profile.isVisible())) await accountMenu(page).click();
      await expect(profile).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expectCell(
      "hidden",
      page.getByRole("button", { name: /View as user/i }),
    );
  });

  for (const caller of ["admin", "super_admin"] as const) {
    test(`${caller} → visible beside the bell on desktop`, async ({
      page,
      signInAs,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openShell(page, signInAs, caller);
      await expectCell("visible", toggle(page));
      await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");

      // Immediately left of the bell, same size, same row.
      const [icon, bellBox] = await Promise.all([
        toggle(page).boundingBox(),
        bell(page).boundingBox(),
      ]);
      if (!icon || !bellBox) throw new Error("icon or bell has no box");
      expect(icon.width).toBeCloseTo(bellBox.width, 0);
      expect(icon.height).toBeCloseTo(bellBox.height, 0);
      expect(icon.y).toBeCloseTo(bellBox.y, 0);
      const gap = bellBox.x - (icon.x + icon.width);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(16);
      // Nothing else in the header sits between them.
      const between = await page
        .getByRole("banner")
        .locator("a, button")
        .evaluateAll(
          (els, [left, right]) =>
            els.filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.left >= left && r.right <= right;
            }).length,
          [icon.x + icon.width, bellBox.x],
        );
      expect(between).toBe(0);
    });

    test(`${caller} → visible in the navigation menu on mobile`, async ({
      page,
      signInAs,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openShell(page, signInAs, caller);
      // Below `lg` the bar keeps the bell; the toggle moves into the menu.
      await expect(bell(page)).toBeVisible();
      await expectCell("hidden", toggle(page));
      const menu = page
        .getByRole("banner")
        .getByRole("button", { name: "Menu", exact: true });
      await expect(async () => {
        if (!(await toggle(page).isVisible())) await menu.click();
        await expect(toggle(page)).toBeVisible({ timeout: 1_000 });
      }).toPass();
      await expectCell("visible", toggle(page));
      await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    });
  }
});
