import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/privacy-policy");
describePage("/terms-of-service");

test("guests can read each policy before Google sign-in", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Privacy policy" }),
  ).toHaveAttribute("href", "/privacy-policy");

  for (const [name, path] of [
    ["Privacy policy", "/privacy-policy"],
    ["Terms of service", "/terms-of-service"],
  ]) {
    await page.goto("/sign-in");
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
