import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/privacy");
describePage("/terms");

test("guests can find the privacy policy before sharing their Google profile", async ({
  page,
}) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  await expect(
    footer.getByRole("link", { name: "Terms of use" }),
  ).toHaveAttribute("href", "/terms");
  await footer.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Privacy policy",
  );
  await page.goto("/sign-in");
  await expect(
    page.getByRole("main").getByRole("link", { name: /privacy policy/i }),
  ).toHaveAttribute("href", "/privacy");
});
