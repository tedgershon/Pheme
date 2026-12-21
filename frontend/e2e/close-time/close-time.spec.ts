import { expect, test } from "../fixtures";
import { fillToSettings } from "../support/market-wizard";

test.use({ claimPopup: "live" });

test("the wizard rejects a gap and submits the previewed occurrence after a zone change", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  const today = "2026-12-01";
  await page.clock.setFixedTime(new Date(`${today}T12:00Z`));
  await page.addInitScript((day) => {
    localStorage.setItem("pheme:claim-popup", day);
  }, today);
  await page.goto("/markets/create");
  await fillToSettings(page);

  const zone = page.getByLabel("Close Date Timezone");
  const close = page.getByLabel("Close date & time");
  const preview = page.locator("#close-at-preview");
  const submit = page.getByRole("button", { name: "Submit for Review" });
  const sent: string[] = [];
  await page.route("**/api/markets", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON().close_at);
    await route.abort();
  });

  await zone.selectOption("America/New_York");
  await close.fill("2027-03-14T02:30");
  await submit.click();
  await expect(page.locator("#close_at-error")).toContainText("does not exist");
  await expect(preview).toHaveCount(0);

  await close.fill("2027-11-07T01:30");
  await expect(preview).toContainText("2027-11-07 05:30 UTC");
  await zone.selectOption("America/Los_Angeles");
  await expect(preview).toContainText("UTC-07:00, then UTC-08:00");
  await expect(preview).toContainText("first occurrence");
  await expect(preview).toContainText("2027-11-07 08:30 UTC");
  expect(sent).toEqual([]);

  await submit.click();
  await expect.poll(() => sent).toEqual(["2027-11-07T08:30:00.000Z"]);
});
