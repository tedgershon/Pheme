// The daily claim popup (#146): the header × is its only close control, a
// dismissal holds for the rest of the Eastern day, and the popup returns on
// the next Eastern day. The browser runs in UTC+14, so its local date is
// ahead of Eastern for most of the day.
//
// The Eastern date arithmetic itself (which date is stored, and when it rolls
// over) is checked in src/lib/__tests__/first-visit-today.test.ts. This file
// keeps what needs a browser: the page's own storage and clock, the banner,
// Escape and the keyboard. The view after a claim is in claim-states.spec.ts.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

test.use({ claimPopup: "live", timezoneId: "Pacific/Kiritimati" });

const MINUTE = 60_000;

function easternDate(at: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(at));
}

/** The most recent Eastern midnight, found by bisection so DST days are exact. */
function lastEasternMidnight(now: number): number {
  const today = easternDate(now);
  let before = now - 26 * 60 * MINUTE; // always an earlier Eastern day
  let after = now;
  while (after - before > 1000) {
    const mid = Math.floor((before + after) / 2);
    if (easternDate(mid) === today) after = mid;
    else before = mid;
  }
  return after;
}

function popup(page: Page) {
  return page.getByRole("dialog");
}

/** The account has loaded and can still claim, and the popup has not opened. */
async function expectClosedWithClaimAvailable(page: Page) {
  await expect(page.getByRole("button", { name: "Claim now" })).toBeVisible();
  // The automatic prompt opens just after the account loads; give it the chance.
  await page.waitForTimeout(750);
  await expect(popup(page)).toHaveCount(0);
}

async function expectOnlyTheHeaderClose(page: Page) {
  const dialog = popup(page);
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(1);
  await expect(dialog.getByRole("button")).toHaveCount(2); // × and the main action
  await expect(dialog.getByText("Maybe later")).toHaveCount(0);
  await expect(
    dialog.getByText(/Come back tomorrow|See you tomorrow/),
  ).toHaveCount(0);
}

test.beforeEach(async ({ resetDailyClaim, setBalance }) => {
  await resetDailyClaim("user");
  await setBalance("user", 500);
});

test("a dismissal before claiming holds until the next Eastern day", async ({
  context,
  page,
  signInAs,
}) => {
  const midnight = lastEasternMidnight(Date.now());
  const lateEvening = midnight - MINUTE;
  // Only the browser clock moves; it stays in the past so the session is valid.
  await context.clock.setFixedTime(lateEvening);
  await signInAs("user");

  await page.goto("/markets");
  const dialog = popup(page);
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /^Claim [\d,]+ Tartan Coins$/ }),
  ).toBeVisible();
  await expectOnlyTheHeaderClose(page);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Navigate elsewhere, then close and reopen Pheme. A new tab starts with no
  // session storage and no page state, so it also covers a reload.
  await page.goto("/leaderboard");
  await expectClosedWithClaimAvailable(page);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/markets");
  await expectClosedWithClaimAvailable(reopened);

  // The coins are still claimable by hand from the banner.
  await reopened.getByRole("button", { name: "Claim now" }).click();
  await expect(popup(reopened)).toBeVisible();
  await popup(reopened).getByRole("button", { name: "Close" }).click();
  await expect(popup(reopened)).toHaveCount(0);

  // The first visit after Eastern midnight prompts again.
  await context.clock.setFixedTime(midnight + MINUTE);
  await reopened.reload();
  await expect(popup(reopened)).toBeVisible();

  // The × works from the keyboard.
  await popup(reopened).getByRole("button", { name: "Close" }).focus();
  await reopened.keyboard.press("Enter");
  await expect(popup(reopened)).toHaveCount(0);
});
