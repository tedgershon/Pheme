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
