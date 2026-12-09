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

// A username with profanity or a slur in it (#191) is refused on save, on the
// field, without naming the term; a valid retry then saves.
test("a prohibited username → 'Choose a different username…'", async ({
  page,
  signInAs,
  apiAs,
}) => {
  await signInAs("user");
  try {
    await page.goto("/profile/edit");
    const username = page.getByRole("textbox", { name: "Username" });
    const save = page.getByRole("button", { name: "Save Changes" });
    await username.fill("b0llocks42");
    await save.click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "Choose a different username. Usernames can't contain profanity or slurs.",
    );
    await expect(username).toHaveValue("b0llocks42");
    await expect(username).toHaveAttribute("aria-invalid", "true");
    expect((await apiAs("user", "GET", "/api/auth/me")).body.username).toBe(
      fixtureUsername("user"),
    );

    const retry = `tartan${Date.now() % 100000}`;
    await username.fill(retry);
    await expect(username).not.toHaveAttribute("aria-invalid");
    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    expect((await apiAs("user", "GET", "/api/auth/me")).body.username).toBe(
      retry,
    );
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      username: fixtureUsername("user"),
    });
  }
});

// A display name with profanity or a slur in it (#194) is refused on save, on
// the Display Name field; nothing is saved, both typed values stay, and a
// valid retry saves them.
test("a prohibited display name → 'Choose a different display name…'", async ({
  page,
  signInAs,
  apiAs,
}) => {
  await signInAs("user");
  try {
    await page.goto("/profile/edit");
    const username = page.getByRole("textbox", { name: "Username" });
    const displayName = page.getByRole("textbox", { name: "Display Name" });
    const save = page.getByRole("button", { name: "Save Changes" });
    const renamed = `tartan${Date.now() % 100000}`;
    await username.fill(renamed);
    await displayName.fill("Casey B.0llocks");
    await save.click();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toHaveText(
      "Choose a different display name. Display names can't contain profanity or slurs.",
    );
    await expect(displayName).toHaveAttribute("aria-invalid", "true");
    await expect(displayName).toHaveAccessibleDescription(
      /Choose a different display name/,
    );
    await expect(username).not.toHaveAttribute("aria-invalid");
    await expect(username).toHaveValue(renamed);
    await expect(displayName).toHaveValue("Casey B.0llocks");
    const me = (await apiAs("user", "GET", "/api/auth/me")).body;
    expect([me.username, me.display_name]).toEqual([
      fixtureUsername("user"),
      "Test user",
    ]);

    await displayName.fill("Casey  B.");
    await expect(displayName).not.toHaveAttribute("aria-invalid");
    await expect(alert).toHaveCount(0);
    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    const saved = (await apiAs("user", "GET", "/api/auth/me")).body;
    expect([saved.username, saved.display_name]).toEqual([renamed, "Casey B."]);
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      username: fixtureUsername("user"),
      display_name: "Test user",
    });
  }
});
