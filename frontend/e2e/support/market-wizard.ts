// Steps through the three-step Create Market wizard with values that pass the
// form's own checks. Each step's Next validates only that step's fields.

import type { Page } from "@playwright/test";

/** The value of a datetime-local input a week from now, in the browser's zone. */
export function inOneWeek() {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Fills steps 1 and 2 and stops on Settings (step 3). */
export async function fillToSettings(
  page: Page,
  { title = "Will the validation test pass?" }: { title?: string } = {},
) {
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Description").fill("Checks field error rendering.");
  await page.getByLabel("Resolution criteria").fill("Resolves by the test.");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Official source").fill("The test suite");
  await page.getByLabel("YES criteria").fill("The test passes.");
  await page.getByLabel("NO criteria").fill("The test fails.");
  await page.getByLabel("Ambiguity criteria").fill("The test is skipped.");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Close date & time").fill(inOneWeek());
}
