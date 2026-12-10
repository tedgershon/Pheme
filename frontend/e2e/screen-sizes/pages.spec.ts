// Every page fits the width of common phones and tablets (#204): nothing sits
// past either edge of the screen unless it is inside its own scrolling or
// clipping box. Each page loads once and is then resized through the widths.

import type { Page } from "@playwright/test";
import { expect, test } from "../controls/market-states";
import type { Caller } from "../fixtures";
import { DEVICE_WIDTHS } from "./devices";

/**
 * Visible elements past the left or right edge, outermost only. An element
 * wholly left of the screen is a visually hidden field, not overflow.
 */
function offScreen() {
  const width = document.documentElement.clientWidth;
  const hits: Element[] = [];
  for (const el of document.body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.right <= 0) continue;
    if (r.right <= width + 1 && r.left >= -1) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.opacity === "0") continue;
    let contained = false;
    for (
      let a = el.parentElement;
      a && a !== document.body;
      a = a.parentElement
    ) {
      if (getComputedStyle(a).overflowX !== "visible") {
        contained = true;
        break;
      }
    }
    if (!contained) hits.push(el);
  }
  return hits
    .filter((el) => !hits.some((other) => other !== el && other.contains(el)))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
      return `<${el.tagName.toLowerCase()}> "${text.slice(0, 40)}" at ${Math.round(r.left)}-${Math.round(r.right)}px`;
    });
}

async function expectPageFits(page: Page, caller: Caller, path: string) {
  await page.goto(path);
  await expect(page.getByRole("banner")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const failures: string[] = [];
  for (const device of DEVICE_WIDTHS) {
    await page.setViewportSize(device);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const found = await page.evaluate(offScreen);
    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    if (found.length || scrollWidth > device.width) {
      failures.push(
        `${caller} ${path} on ${device.name} (${device.width}px, page ${scrollWidth}px): ${found.join("; ")}`,
      );
    }
  }
  expect(failures).toEqual([]);
}

const PUBLIC = [
  "/",
  "/markets",
  "/resolutions",
  "/leaderboard",
  "/contact",
  "/market-guidelines",
  "/privacy-policy",
  "/terms-of-service",
];

test.describe.configure({ timeout: 10 * 60_000 });

test("signed-out pages fit phones and tablets", async ({ page, marketIn }) => {
  const open = await marketIn("open", { bettors: ["user"] });
  const resolved = await marketIn("resolved", { bettors: ["user"] });
  for (const path of [
    ...PUBLIC,
    "/sign-in",
    `/markets/${open.slug}`,
    `/markets/${resolved.slug}`,
  ]) {
    await expectPageFits(page, "anon", path);
  }
});

test("a user's pages fit phones and tablets", async ({
  page,
  signInAs,
  marketIn,
  setBalance,
}) => {
  // A five-digit balance and positions in several states.
  await setBalance("user", 99_999);
  const open = await marketIn("open", {
    creator: "super_admin",
    bettors: ["user", "admin"],
  });
  const proposed = await marketIn("proposed", { bettors: ["user"] });
  const disputed = await marketIn("disputed", {
    creator: "super_admin",
    bettors: ["user", "admin"],
    disputer: "user",
  });
  const resolved = await marketIn("resolved", { bettors: ["user"] });
  await signInAs("user");
  for (const path of [
    ...PUBLIC,
    "/portfolio",
    "/profile",
    "/profile/edit",
    "/rewards",
    "/markets/create",
    `/markets/${open.slug}`,
    `/markets/${proposed.slug}`,
    `/markets/${disputed.slug}`,
    `/markets/${resolved.slug}`,
  ]) {
    await expectPageFits(page, "user", path);
  }
});

test("admin pages fit phones and tablets", async ({
  page,
  signInAs,
  marketIn,
}) => {
  // Something in each review queue.
  await marketIn("proposed", { bettors: ["user"] });
  const disputed = await marketIn("disputed", {
    creator: "super_admin",
    bettors: ["user", "admin"],
    disputer: "user",
  });
  await marketIn("community", { bettors: ["user"] });
  const review = await marketIn("admin_review", { bettors: ["user"] });
  await signInAs("super_admin");
  for (const path of [
    "/admin",
    "/admin/creator-follow-up",
    "/admin/disputes",
    "/admin/resolve",
    "/admin/review",
    "/admin/stats",
    "/admin/users",
    `/markets/${disputed.slug}`,
    `/markets/${review.slug}`,
  ]) {
    await expectPageFits(page, "super_admin", path);
  }
});
