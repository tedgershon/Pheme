// A profile save must not make the account look able to claim (#183). The
// PATCH /api/auth/profile response once carried schema defaults for the claim
// fields (claimed_today false, claim_eligible true, claim_amount 1000); the
// client cached them and the first-visit prompt opened with "0 Tartan Coins
// are ready". Saves now return only the stored profile (#222), and the API
// test at the end checks that payload. The browser tests still force the old
// defaults into every response, so the client stays safe if a server sends
// them, and hold the account refetch that follows the save open.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import {
  claimMarker,
  countClaimRequests,
  holdAccountFetches,
  popup,
} from "./helpers";

test.use({ claimPopup: "live" });

const MISLEADING_DEFAULTS = {
  claimed_today: false,
  claim_eligible: true,
  claim_amount: 1000,
  above_cap: false,
};

/** Every profile save answers with the schema's claim defaults. */
async function patchWithClaimDefaults(page: Page) {
  await page.route("**/api/auth/profile", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, ...MISLEADING_DEFAULTS },
    });
  });
}

/**
 * Saves a new display name on /profile/edit, holds the account refetch that
 * follows, and checks the popup stays closed and unrecorded throughout.
 */
async function saveProfileWithoutPrompt(page: Page) {
  const claims = countClaimRequests(page);
  const markerBefore = await claimMarker(page);
  await patchWithClaimDefaults(page);
  const hold = await holdAccountFetches(page);
  await page.getByRole("textbox", { name: "Display Name" }).fill("Claim Check");
  await page.getByRole("button", { name: "Save Changes" }).click();

  // The save has answered and the authoritative refetch is still open.
  await hold.requested;
  await page.waitForTimeout(750);
  await expect(popup(page)).toHaveCount(0);
  expect(await claimMarker(page)).toBe(markerBefore);

  hold.release();
  await expect(page.getByText("Profile updated!")).toBeVisible();
  await page.waitForTimeout(750);
  await expect(popup(page)).toHaveCount(0);
  expect(await claimMarker(page)).toBe(markerBefore);
  expect(claims.count).toBe(0);
}

for (const account of [
  { name: "an account that already claimed today", balance: 500, claim: true },
  { name: "an account at the 5,000 cap", balance: 5_000, claim: false },
]) {
  test(`saving the profile of ${account.name} never opens the daily popup`, async ({
    page,
    signInAs,
    apiAs,
    setBalance,
    resetDailyClaim,
  }) => {
    await resetDailyClaim("user");
    await setBalance("user", account.balance);
    if (account.claim) {
      // As if claimed in another browser: this one has no prompt marker.
      const claimed = await apiAs("user", "POST", "/api/auth/claim-daily");
      expect(claimed.status).toBe(200);
    }
    const original = (await apiAs("user", "GET", "/api/auth/me")).body;
    await signInAs("user");
    try {
      await page.goto("/profile/edit");
      await expect(
        page.getByRole("heading", { name: "Edit profile" }),
      ).toBeVisible();
      expect(await claimMarker(page)).toBeNull();

      await saveProfileWithoutPrompt(page);
      expect(await claimMarker(page)).toBeNull();
    } finally {
      await apiAs("user", "PATCH", "/api/auth/profile", {
        display_name: original.display_name,
      });
    }
  });
}

test("an eligible first visit prompts once, and a later profile save does not reopen it", async ({
  page,
  signInAs,
  apiAs,
  setBalance,
  resetDailyClaim,
}) => {
  await resetDailyClaim("user");
  await setBalance("user", 500);
  const original = (await apiAs("user", "GET", "/api/auth/me")).body;
  await signInAs("user");
  try {
    await page.goto("/markets");
    await expect(popup(page)).toBeVisible();
    expect(await claimMarker(page)).not.toBeNull();
    await page.keyboard.press("Escape");
    await expect(popup(page)).toHaveCount(0);

    await page.goto("/profile/edit");
    await expect(
      page.getByRole("heading", { name: "Edit profile" }),
    ).toBeVisible();
    await saveProfileWithoutPrompt(page);
    // The coins are still there to claim by hand.
    await expect(page.getByRole("button", { name: "Claim now" })).toBeVisible();
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      display_name: original.display_name,
    });
  }
});

const STORED_FIELDS = [
  "andrew_id",
  "avatar_url",
  "created_at",
  "display_name",
  "equipped_badges",
  "id",
  "role",
  "username",
  "username_confirmed",
];
// PATCH also names the photo the save replaced (#228).
const PATCH_FIELDS = [
  ...STORED_FIELDS,
  "avatar_revision",
  "replaced_avatar_url",
].sort();
const COMPUTED_FIELDS = [
  "above_cap",
  "claim_amount",
  "claim_eligible",
  "claimed_today",
  "current_streak",
  "longest_streak",
  "tartan_coin_balance",
];

function pick(body: Record<string, unknown>, fields: string[]) {
  return Object.fromEntries(fields.map((field) => [field, body[field]]));
}

for (const account of [
  { name: "claimed today", balance: 500, claim: true },
  { name: "at the 5,000 cap", balance: 5_000, claim: false },
]) {
  test(`both profile saves return the stored profile and leave the account ${account.name} unchanged`, async ({
    apiAs,
    setBalance,
    resetDailyClaim,
  }) => {
    await resetDailyClaim("user");
    await setBalance("user", account.balance);
    if (account.claim) {
      expect(
        (await apiAs("user", "POST", "/api/auth/claim-daily")).status,
      ).toBe(200);
    }
    const before = (await apiAs("user", "GET", "/api/auth/me")).body;
    expect(Object.keys(before).sort()).toEqual(
      [...STORED_FIELDS, "avatar_revision", ...COMPUTED_FIELDS].sort(),
    );
    try {
      const patched = await apiAs("user", "PATCH", "/api/auth/profile", {
        display_name: "Save Contract",
      });
      expect(patched.status).toBe(200);
      expect(Object.keys(patched.body).sort()).toEqual(PATCH_FIELDS);
      expect(patched.body.replaced_avatar_url).toBeNull();
      expect(patched.body.avatar_revision).toBe(before.avatar_revision);
      expect(patched.body.display_name).toBe("Save Contract");
      expect(patched.body.andrew_id).toBe(before.andrew_id);

      // The first sign-in route, saving the unchanged username.
      const created = await apiAs("user", "POST", "/api/auth/profile", {
        username: before.username,
        display_name: "Save Contract",
      });
      expect(created.status).toBe(201);
      expect(Object.keys(created.body).sort()).toEqual(STORED_FIELDS);
      expect(created.body.username_confirmed).toBe(true);

      const after = (await apiAs("user", "GET", "/api/auth/me")).body;
      expect(after.display_name).toBe("Save Contract");
      expect(pick(after, COMPUTED_FIELDS)).toEqual(
        pick(before, COMPUTED_FIELDS),
      );
    } finally {
      await apiAs("user", "PATCH", "/api/auth/profile", {
        display_name: before.display_name,
      });
    }
  });
}
