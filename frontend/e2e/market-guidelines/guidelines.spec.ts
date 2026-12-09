// Market approval guidelines (#190): the public page, the note on step one of
// Create Market and the reviewer reference on /admin/review.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const PATH = "/market-guidelines";
const NOTE =
  "Markets must adhere to our guidelines: avoid profanity, calls to violence, and information that identifies a student.";

// Written out here, not imported, so the page is checked against the issue.
const CATEGORIES = [
  ["student_privacy", "Student identification or private information"],
  ["minor_subject", "Market about a minor"],
  ["self_harm", "Suicide or self-harm"],
  ["violence", "Violence or threats"],
  ["illegal_activity", "Illegal activity"],
  ["substance_use", "Drug or alcohol use"],
  ["discrimination", "Discrimination or hate"],
  ["sexual_content", "Sexually explicit or sexualizing content"],
  ["harassment", "Harassment or degrading content"],
  ["misleading_information", "False or misleading information"],
] as const;

const DRAFT_KEY = "pheme:create-market-draft";

function guidelinesNote(page: Page) {
  return page.getByRole("paragraph").filter({ hasText: "Markets must adhere" });
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a signed-out visitor can read every guideline", async ({ page }) => {
  await page.goto(PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Market approval guidelines" }),
  ).toBeVisible();
  await expect(
    page.getByText("An admin reviews every proposed market"),
  ).toContainText(
    "the title, description, outcome criteria and supporting links",
  );

  for (const criterion of [
    "A clear yes/no question.",
    "A closing date.",
    "Observable evidence.",
  ]) {
    await expect(page.getByText(criterion, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByText(
      "“Will the university announce extended library hours by Friday?”",
    ),
  ).toContainText("Name the official source and the date");
  await expect(
    page.getByText("“the only student in a particular campus role”"),
  ).toBeVisible();

  const rules = page.locator("dl > div");
  await expect(rules).toHaveCount(CATEGORIES.length + 1);
  await expect(page.locator("#profanity dt")).toHaveText("Profanity or slurs");
  await expect(page.locator("#profanity dd")).toContainText("profanity");
  for (const [key, label] of CATEGORIES) {
    await expect(page.locator(`#${key} dt`)).toHaveText(label);
    await expect(page.locator(`#${key} dd`)).not.toBeEmpty();
  }
});

test("the guidelines page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Market approval guidelines" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("step one links to the guidelines from above the first input", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/markets/create");
  const note = guidelinesNote(page);
  await expect(note).toHaveText(NOTE);
  const link = note.getByRole("link", { name: "our guidelines", exact: true });
  await expect(link).toHaveAttribute("href", PATH);

  // Below the step heading and above the Title input.
  const heading = await page.locator("#step-title").boundingBox();
  const noteBox = await note.boundingBox();
  const title = await page.getByLabel("Title").boundingBox();
  expect(heading && noteBox && title).toBeTruthy();
  if (!heading || !noteBox || !title) return;
  expect(noteBox.y).toBeGreaterThan(heading.y);
  expect(noteBox.y + noteBox.height).toBeLessThan(title.y);

  // Visibly a link: underlined, unlike the note around it.
  await expect(link).toHaveCSS("text-decoration-line", "underline");

  // The note is on step one only.
  await page.getByLabel("Title").fill("Will the guidelines note move?");
  await page.getByLabel("Description").fill("Checks the note placement.");
  await page.getByLabel("Resolution criteria").fill("Resolves by the test.");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("These fields will be reviewed")).toBeVisible();
  await expect(guidelinesNote(page)).toHaveCount(0);
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 375, height: 740 },
]) {
  test(`reading the guidelines from the keyboard keeps the draft (${viewport.name})`, async ({
    page,
    signInAs,
  }) => {
    await page.setViewportSize(viewport);
    await signInAs("user");
    await page.goto("/markets/create");
    const title = "Will the draft survive reading the guidelines?";
    await expect(async () => {
      await page.getByLabel("Title").fill(title);
      await page.getByLabel("Description").fill("A draft in progress.");
      await expect
        .poll(() =>
          page.evaluate((key) => localStorage.getItem(key) ?? "", DRAFT_KEY),
        )
        .toContain(title);
    }).toPass();

    // The link is the first stop after the step heading.
    await page.locator("#step-title").focus();
    await page.keyboard.press("Tab");
    const link = guidelinesNote(page).getByRole("link", {
      name: "our guidelines",
    });
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
    await page.keyboard.press("Enter");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Market approval guidelines",
      }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(PATH);
    await expectNoHorizontalScroll(page);

    await page.goBack();
    await expect(page.getByLabel("Title")).toHaveValue(title);
    await expect(page.getByLabel("Description")).toHaveValue(
      "A draft in progress.",
    );
  });
}

test("a reviewer can quote a guideline in the note", async ({
  page,
  signInAs,
  seedMarket,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
  });
  await signInAs("admin");
  await page.goto(`/admin/review?marketId=${market.id}`);
  const row = page.locator(`#review-market-${market.id}`);
  await expect(row).toContainText(market.title);

  const reference = row.getByText("Approval guidelines", { exact: true });
  const notes = row.getByLabel("Notes for Creator");
  await expect(async () => {
    await reference.click();
    await expect(
      row.getByRole("link", { name: /public guidelines/ }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass();

  const link = row.getByRole("link", { name: /public guidelines/ });
  await expect(link).toHaveAttribute("href", PATH);
  await expect(link).toHaveAttribute("target", "_blank");
  for (const [, label] of CATEGORIES) {
    await expect(
      row.getByRole("button", { name: `Add “${label}” to note` }),
    ).toBeVisible();
  }

  await row
    .getByRole("button", { name: "Add “Violence or threats” to note" })
    .click();
  await expect(notes).toHaveValue(
    /^Violence or threats: The proposal depicts violence/,
  );
  await row
    .getByRole("button", { name: "Add “Profanity or slurs” to note" })
    .click();
  await expect(notes).toHaveValue(
    /^Violence or threats: .+\nProfanity or slurs: Proposals can’t contain profanity/,
  );
  // The reference only fills the note; denying still needs the admin's click.
  await expect(row.getByRole("button", { name: "Deny Market" })).toBeEnabled();
});
