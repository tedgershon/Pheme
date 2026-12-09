// USERNAME_TAKEN in the profile editor (#160): the message appears on the
// Username field and the typed name stays for the user to adjust.

import { expect, test } from "../fixtures";
import { fixtureUsername } from "../support/local-stack";

test("USERNAME_TAKEN → 'That username is taken. Choose another.'", async ({
  page,
  signInAs,
  apiAs,
}) => {
  await signInAs("user");
  await page.goto("/profile/edit");
  const username = page.getByRole("textbox", { name: "Username" });
  await username.fill(fixtureUsername("admin"));
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "That username is taken. Choose another.",
  );
  await expect(username).toHaveValue(fixtureUsername("admin"));
  await expect(username).toHaveAttribute("aria-invalid", "true");
  expect((await apiAs("user", "GET", "/api/auth/me")).body.username).toBe(
    fixtureUsername("user"),
  );
});
