import path from "node:path";
import { expect, test } from "../fixtures";
import { fixtureUsername, REPO_ROOT } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

test("the name card reveals its pencil on hover and opens the editor with the keyboard", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/portfolio");
  const trigger = page.getByRole("button", { name: "Account menu" });
  await trigger.click();
  const card = page.getByRole("link", { name: "Edit profile" });
  // The card names the account by its public username, never its Andrew ID.
  await expect(card).not.toContainText("test-user");
  const pencil = card.locator("svg").locator("..");
  await expect(pencil).toHaveCSS("opacity", "0");
  await card.getByText(fixtureUsername("user"), { exact: true }).hover();
  await expect(pencil).toHaveCSS("opacity", "0");
  await pencil.hover();
  await expect(pencil).toHaveCSS("opacity", "1");
  await page.mouse.move(2, 400);
  await trigger.focus();
  await page.keyboard.press("Tab");
  await expect(card).toBeFocused();
  await expect(pencil).toHaveCSS("opacity", "0");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/profile\/edit$/);
  await expect(
    page.getByRole("heading", { name: "Edit profile" }),
  ).toBeVisible();
});

test.describe("touch account menu", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("the name card opens on touch with the hover pencil hidden", async ({
    page,
    signInAs,
  }) => {
    await signInAs("user");
    await page.goto("/portfolio");
    await page.getByRole("button", { name: "Account menu" }).tap();
    const card = page.getByRole("link", { name: "Edit profile" });
    await expect(card.locator("svg").locator("..")).toHaveCSS("opacity", "0");
    await card.getByText(fixtureUsername("user"), { exact: true }).tap();
    await expect(page).toHaveURL(/\/profile\/edit$/);
    await page.getByLabel("Display Name").tap();
    await expect(page.getByLabel("Display Name")).toBeFocused();
  });
});

test("profile changes are validated and the name, upload and removal require Save Changes", async ({
  page,
  signInAs,
  apiAs,
}) => {
  const original = (await apiAs("user", "GET", "/api/auth/me")).body;
  await signInAs("user");
  try {
    await page.goto("/profile");
    await expect(
      page.getByRole("region", { name: "Your streaks" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Edit profile" }).click();
    const name = page.getByRole("textbox", { name: "Display Name" });
    const save = page.getByRole("button", { name: "Save Changes" });
    // The Andrew ID is shown read-only; the username and name are editable.
    const andrewId = page.getByRole("textbox", { name: "Andrew ID" });
    await expect(andrewId).toHaveValue(original.andrew_id);
    await expect(andrewId).not.toBeEditable();
    await expect(page.locator("input[type=text]:not([readonly])")).toHaveCount(
      2,
    );
    const username = page.getByRole("textbox", { name: "Username" });
    await expect(username).toHaveValue(original.username);
    // Each name field counts down the characters left, inside the field.
    await expect(username).toHaveAccessibleDescription(
      `Your username is visible to other users ${20 - original.username.length}/20 characters left`,
    );
    await username.fill("abcde");
    await expect(username).toHaveAccessibleDescription(
      /15\/20 characters left$/,
    );
    // A blank display name shows the username, so it is the placeholder.
    await name.fill("");
    await expect(name).toHaveAttribute("placeholder", "abcde");
    await expect(name).toHaveAccessibleDescription("32/32 characters left");
    await name.fill("Ada");
    await expect(name).toHaveAccessibleDescription("29/32 characters left");
    // Characters a name may not contain are never entered, typed or pasted,
    // and the caret stays where the user was typing.
    await username.fill("");
    await username.pressSequentially("Ab_c.D! 9");
    await expect(username).toHaveValue("abcd9");
    await username.press("Home");
    await username.pressSequentially("@x");
    await expect(username).toHaveValue("xabcd9");
    await username.fill("tar.tan@cmu.edu");
    await expect(username).toHaveValue("tartancmuedu");
    await name.fill("");
    await name.pressSequentially("Ada @Love<lace>!");
    await expect(name).toHaveValue("Ada Lovelace");
    await name.fill("Dr. Who-Smith_2 & Co; ¿Zoë?");
    await expect(name).toHaveValue("Dr. Who-Smith_2  Co Zo");
    await username.fill("ab");
    await save.press("Enter");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "Your username must be at least 3 characters",
    );
    await expect(username).toHaveValue("ab");
    await username.fill(original.username);
    await name.fill("  Updated   User ");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload profile photo" }).click();
    await (await chooser).setFiles(
      path.join(REPO_ROOT, "frontend/public/assets/miami-badge.png"),
    );
    const before = (await apiAs("user", "GET", "/api/auth/me")).body;
    expect(before.display_name).toBe(original.display_name);
    expect(before.avatar_url).toBe(original.avatar_url);
    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    await page.goto("/profile");
    const identity = page.getByRole("region", { name: "Account details" });
    await expect(identity.getByRole("heading")).toHaveText("Updated User");
    await expect(identity.locator("img")).toHaveAttribute(
      "src",
      /\/avatars\/.+\/avatar-v[0-9]+-[0-9a-f]+\.png/,
    );
    await identity.getByRole("link", { name: "Edit profile" }).click();
    await page.getByRole("button", { name: "Remove photo" }).click();
    expect(
      (await apiAs("user", "GET", "/api/auth/me")).body.avatar_url,
    ).toBeTruthy();
    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    await page.goto("/profile");
    await expect(identity.getByText("UU", { exact: true })).toBeVisible();
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      username: original.username,
      display_name: original.display_name,
      avatar_url: original.avatar_url,
    });
  }
});

// A photo save that the API rejects changes neither the saved photo nor the
// stored files (#228): an upload goes to a new file, deleted when the save is
// rejected, and a removal deletes files only after its save succeeds.
test("a rejected photo save keeps the saved photo and its file; the retry replaces or removes it", async ({
  page,
  signInAs,
  apiAs,
}) => {
  const original = (await apiAs("user", "GET", "/api/auth/me")).body;
  const folder = serviceClient().storage.from("avatars");
  const stored = async () => {
    const { data, error } = await folder.list(original.id);
    if (error) throw error;
    return (data ?? []).map((file) => file.name).sort();
  };
  const savedPhoto = async () =>
    (await apiAs("user", "GET", "/api/auth/me")).body.avatar_url;
  await signInAs("user");
  try {
    await page.goto("/profile/edit");
    const username = page.getByRole("textbox", { name: "Username" });
    const save = page.getByRole("button", { name: "Save Changes" });
    const alert = page.getByRole("main").getByRole("alert");
    const navbarPhoto = page
      .getByRole("button", { name: "Account menu" })
      .locator("img");
    const pickPhoto = async () => {
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload profile photo" }).click();
      await (await chooser).setFiles(
        path.join(REPO_ROOT, "frontend/public/assets/miami-badge.png"),
      );
    };
    const saveRejected = async () => {
      await username.fill(fixtureUsername("admin"));
      await save.click();
      await expect(alert).toHaveText("That username is taken. Choose another.");
    };
    const saveAccepted = async () => {
      await username.fill(original.username);
      await save.click();
      await expect(page.getByText("Profile updated!")).toBeVisible();
    };
    const filesBefore = await stored();

    await pickPhoto();
    await saveRejected();
    expect(await stored()).toEqual(filesBefore);
    expect(await savedPhoto()).toBe(original.avatar_url);

    await saveAccepted();
    const files = await stored();
    expect(files).toHaveLength(1);
    const [first] = files;
    const firstUrl = await savedPhoto();
    expect(firstUrl).toMatch(new RegExp(`/avatars/${original.id}/${first}$`));
    await expect(navbarPhoto).toHaveAttribute("src", new RegExp(first));

    // The same file type again: the saved file is neither replaced nor deleted.
    await pickPhoto();
    await saveRejected();
    expect(await stored()).toEqual([first]);
    expect(await savedPhoto()).toBe(firstUrl);
    await expect(navbarPhoto).toHaveAttribute("src", new RegExp(first));

    await page.getByRole("button", { name: "Remove photo" }).click();
    await saveRejected();
    expect(await stored()).toEqual([first]);
    expect(await savedPhoto()).toBe(firstUrl);
    expect((await page.request.get(firstUrl)).ok()).toBe(true);
    await expect(navbarPhoto).toHaveAttribute("src", new RegExp(first));

    await saveAccepted();
    expect(await stored()).toEqual([]);
    expect(await savedPhoto()).toBeNull();
    await expect(navbarPhoto).toHaveCount(0);
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      username: original.username,
      avatar_url: original.avatar_url,
    });
    const leftover = (await stored()).map((name) => `${original.id}/${name}`);
    if (leftover.length > 0) await folder.remove(leftover);
  }
});

// A removed photo whose file cannot be deleted stays public, so the editor
// keeps that file and lets Save Changes retry it with nothing else to save,
// also after leaving the page (#228, #65).
test("a photo file that could not be deleted is deleted by a later Save Changes", async ({
  page,
  signInAs,
  apiAs,
}) => {
  const original = (await apiAs("user", "GET", "/api/auth/me")).body;
  const folder = serviceClient().storage.from("avatars");
  const stored = async () => {
    const { data, error } = await folder.list(original.id);
    if (error) throw error;
    return (data ?? []).map((file) => file.name).sort();
  };
  await signInAs("user");
  try {
    await page.goto("/profile/edit");
    const save = page.getByRole("button", { name: "Save Changes" });
    const undeleted = page.getByRole("status").filter({
      hasText: "A photo you no longer use could not be deleted.",
    });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload profile photo" }).click();
    await (await chooser).setFiles(
      path.join(REPO_ROOT, "frontend/public/assets/miami-badge.png"),
    );
    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    const [photo] = await stored();
    expect(photo).toMatch(/^avatar-v[0-9]+-[0-9a-f]+\.png$/);

    // Storage refuses the first deletion of a file in the bucket.
    let refused = 0;
    await page.route(/\/storage\/v1\/object\/avatars$/, async (route) => {
      if (route.request().method() !== "DELETE" || refused > 0) {
        return route.fallback();
      }
      refused += 1;
      await route.fulfill({
        status: 500,
        json: { statusCode: "500", error: "Internal", message: "unavailable" },
      });
    });
    await page.getByRole("button", { name: "Remove photo" }).click();
    await save.click();
    await expect.poll(() => refused).toBe(1);
    // With nothing else to save, Save Changes is the retry.
    await expect(save).toBeEnabled();
    await expect(undeleted).toBeVisible();
    // The profile save stands; the file is still stored and public.
    expect(
      (await apiAs("user", "GET", "/api/auth/me")).body.avatar_url,
    ).toBeNull();
    expect(await stored()).toEqual([photo]);

    // Leaving the editor keeps the file to delete.
    await page.goto("/profile");
    await page.goto("/profile/edit");
    await expect(undeleted).toBeVisible();
    await expect(save).toBeEnabled();

    await save.click();
    await expect(page.getByText("Profile updated!")).toBeVisible();
    await expect(undeleted).toHaveCount(0);
    expect(await stored()).toEqual([]);
    await expect(save).toBeDisabled();
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      avatar_url: original.avatar_url,
    });
    const leftover = (await stored()).map((name) => `${original.id}/${name}`);
    if (leftover.length > 0) await folder.remove(leftover);
  }
});
