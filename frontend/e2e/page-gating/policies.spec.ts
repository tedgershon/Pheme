import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/privacy-policy");
describePage("/terms-of-service");
describePage("/market-guidelines");
describePage("/contact");

test("guests can read each policy before Google sign-in", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(
    page.locator('a[href="/privacy-policy"], a[href="/terms-of-service"]'),
  ).toHaveCount(0);

  for (const [name, path] of [
    ["Privacy policy", "/privacy-policy"],
    ["Terms of service", "/terms-of-service"],
  ]) {
    await page.goto("/sign-in");
    await expect(
      page.getByRole("paragraph").filter({ hasText: "@andrew.cmu.edu" }),
    ).toHaveText(
      "Pheme uses your @andrew.cmu.edu email to create your account.",
    );
    await expect(
      page.getByRole("paragraph").filter({ hasText: "Read the" }),
    ).toHaveText("Read the privacy policy and terms of service");
    const link = page.getByRole("link", {
      name: name.toLowerCase(),
      exact: true,
    });
    await expect(link).toHaveAttribute("href", path);
    await link.click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(path);
  }
  expect((await request.get("/terms", { maxRedirects: 0 })).status()).toBe(404);
});

// #167: the policies match the product, send readers to the public contact
// form, and publish no personal contact details.
const PERSONAL_CONTACT = /gmail|\[at\]|\[dot\]|mailto:/i;

test("the privacy policy links its contact sentence to the form", async ({
  page,
}) => {
  await page.goto("/privacy-policy");
  const article = page.locator("article");
  await expect(
    article.getByRole("paragraph").filter({ hasText: "For support" }),
  ).toHaveText(
    "For support, questions about your data or an account deletion request, fill out the form here.",
  );
  await expect(article.locator('a[href="/market-guidelines"]')).toHaveCount(0);
  expect(await article.textContent()).not.toMatch(/guidelines/i);
  await expect(article.getByRole("heading", { level: 2 })).toHaveText([
    "What we collect and why",
    "What others can see",
    "Your choices",
  ]);

  const link = article.getByRole("link", {
    name: "fill out the form here",
    exact: true,
  });
  await expect(link).toHaveAttribute("href", "/contact");
  await link.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Contact Pheme" }),
  ).toBeVisible();
  await expect(page.getByRole("form", { name: "Contact form" })).toBeVisible();
});

test("the terms state who can join and reference the guidelines once", async ({
  page,
}) => {
  await page.goto("/terms-of-service");
  const article = page.locator("article");
  const text = (await article.textContent()) ?? "";
  expect(text).not.toContain("approved by a Pheme administrator");
  expect(text).toContain(
    "Anyone can browse Pheme’s public markets and leaderboards without an account.",
  );
  expect(text).toContain("@andrew.cmu.edu email address");
  expect(text).toContain(
    "Tartan Coins cannot be bought, sold or cashed out, or exchanged for money or anything else of value.",
  );
  expect(text).toContain("You cannot bet on a market you created");
  expect(text).toContain(
    "Anyone except the creator can challenge it within 24 hours.",
  );
  expect(text).not.toContain("72 hours");
  expect(text).toContain(
    "For questions about these terms, please fill out our contact form.",
  );

  expect(text.match(/guidelines/gi)).toHaveLength(1);
  expect(text).toContain("Markets must follow our market creation guidelines.");
  const guidelines = article.getByRole("link", {
    name: "market creation guidelines",
    exact: true,
  });
  await expect(guidelines).toHaveAttribute("href", "/market-guidelines");
  await expect(article.locator('a[href="/market-guidelines"]')).toHaveCount(1);

  const contact = article.getByRole("link", {
    name: "contact form",
    exact: true,
  });
  await expect(contact).toHaveAttribute("href", "/contact");
  await guidelines.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Market approval guidelines" }),
  ).toBeVisible();
  await page.goBack();
  await contact.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Contact Pheme" }),
  ).toBeVisible();
});

test("no policy page or the contact form publishes a personal address", async ({
  page,
  request,
}) => {
  for (const path of ["/privacy-policy", "/terms-of-service", "/contact"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).not.toMatch(PERSONAL_CONTACT);
    await page.goto(path);
    expect(await page.content(), path).not.toMatch(PERSONAL_CONTACT);
    for (const href of await page
      .locator("a[href]")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""))) {
      expect(href, path).not.toMatch(PERSONAL_CONTACT);
    }
  }
});
