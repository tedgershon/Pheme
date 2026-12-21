// The Create Market close time across US clock changes (#235). The wizard
// turns a wall time in the chosen zone into the UTC instant it sends. A time
// the clock skips is refused, and the instant described under the picker is
// the one in the request.
//
// The clock changes are found from the real date: the next change that is at
// least two days away and inside the two-year window, so this keeps working.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { fillToSettings } from "../support/market-wizard";

const NEW_YORK = "America/New_York";
const CREATE = { method: "POST", path: "/api/markets" };

/** The nth (1-based) Sunday of a month, as YYYY-MM-DD. */
function nthSunday(year: number, month: number, n: number) {
  const first = new Date(Date.UTC(year, month, 1));
  const day = 1 + ((7 - first.getUTCDay()) % 7) + 7 * (n - 1);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/** The next US spring-forward (2nd Sunday of March) or fall-back (1st of November) day. */
function nextChangeDay(kind: "spring" | "fall") {
  const soonest = Date.now() + 2 * 86_400_000;
  for (let year = new Date().getUTCFullYear(); ; year += 1) {
    const day =
      kind === "spring" ? nthSunday(year, 2, 2) : nthSunday(year, 10, 1);
    if (Date.parse(`${day}T12:00:00Z`) > soonest) return day;
  }
}

async function chooseClose(page: Page, wall: string, timeZone = NEW_YORK) {
  await page.getByLabel("Close Date Timezone").selectOption(timeZone);
  await page.getByLabel("Close date & time").fill(wall);
}

/** Collect the close_at of every create request. Nothing is created: each request ends here. */
async function watchCreate(page: Page) {
  const sent: string[] = [];
  await page.route(`**${CREATE.path}`, async (route) => {
    if (route.request().method() !== CREATE.method) return route.continue();
    sent.push(route.request().postDataJSON().close_at);
    await route.abort();
  });
  return sent;
}

const submit = (page: Page) =>
  page.getByRole("button", { name: "Submit for Review" }).click();

test("a time the clock skips is refused, with the reason beside the field", async ({
  page,
  signInAs,
}) => {
  const day = nextChangeDay("spring");
  await signInAs("user");
  const sent = await watchCreate(page);
  await page.goto("/markets/create");
  await fillToSettings(page);
  await chooseClose(page, `${day}T02:30`);

  const alert = page.getByRole("alert").filter({ hasText: "does not exist" });
  await expect(alert).toContainText(`2:30 AM does not exist in ${NEW_YORK}`);
  await expect(page.locator("#close-at-preview")).toHaveCount(0);
  await submit(page);
  await expect(page.locator("#close_at-error")).toContainText("does not exist");
  // The refused submit sends nothing; give a stray request time to show up.
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);

  // The next minute that exists is accepted and described.
  await page.getByLabel("Close date & time").fill(`${day}T03:00`);
  await expect(alert).toHaveCount(0);
  await expect(page.locator("#close-at-preview")).toContainText(
    `3:00 AM EDT (UTC-04:00), which is ${day} 07:00 UTC.`,
  );
});

test("a repeated time names the occurrence used and sends that instant", async ({
  page,
  signInAs,
}) => {
  const day = nextChangeDay("fall");
  await signInAs("user");
  const sent = await watchCreate(page);
  await page.goto("/markets/create");
  await fillToSettings(page);
  await chooseClose(page, `${day}T01:30`);

  const preview = page.locator("#close-at-preview");
  await expect(preview).toContainText("1:30 AM EDT (UTC-04:00)");
  await expect(preview).toContainText(
    `happens twice in ${NEW_YORK} (UTC-04:00, then UTC-05:00). Using the first.`,
  );
  const shown = (await preview.innerText()).match(
    /which is (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC/,
  );
  expect(shown).not.toBeNull();

  await submit(page);
  await expect.poll(() => sent.length).toBe(1);
  // 01:30 EDT, the first of the two 01:30s.
  expect(sent[0]).toBe(`${day}T05:30:00.000Z`);
  expect(sent[0]).toBe(`${shown?.[1]}T${shown?.[2]}:00.000Z`);
});

test("an ordinary day sends the instant shown, and switching zones updates both", async ({
  page,
  signInAs,
}) => {
  const day = nextChangeDay("fall");
  // The week after the fall change has a fixed offset (EST, PST).
  const wall = `${new Date(Date.parse(`${day}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)}T09:30`;
  const date = wall.slice(0, 10);
  await signInAs("user");
  const sent = await watchCreate(page);
  await page.goto("/markets/create");
  await fillToSettings(page);

  await chooseClose(page, wall, NEW_YORK);
  const preview = page.locator("#close-at-preview");
  await expect(preview).toContainText(
    `9:30 AM EST (UTC-05:00), which is ${date} 14:30 UTC.`,
  );
  await expect(preview).not.toContainText("twice");

  await page
    .getByLabel("Close Date Timezone")
    .selectOption("America/Los_Angeles");
  await expect(preview).toContainText(
    `9:30 AM PST (UTC-08:00), which is ${date} 17:30 UTC.`,
  );

  await submit(page);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toBe(`${date}T17:30:00.000Z`);
});
