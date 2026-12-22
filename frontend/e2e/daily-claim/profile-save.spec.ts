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

test("both profile saves preserve the wallet, daily claim and streak", async ({
  apiAs,
  resetDailyClaim,
  setBalance,
}) => {
  await resetDailyClaim("user");
  await setBalance("user", 500);
  const claim = await apiAs("user", "POST", "/api/auth/claim-daily");
  expect(claim.status).toBe(200);

  const account = () => apiAs("user", "GET", "/api/auth/me");
  const { status, body: before } = await account();
  expect(status).toBe(200);
  expect(before).toMatchObject({
    claimed_today: true,
    tartan_coin_balance: 1500,
    current_streak: expect.any(Number),
    longest_streak: expect.any(Number),
  });

  try {
    for (const [method, expectedStatus, changes] of [
      ["PATCH", 200, { display_name: "Edited" }],
      ["POST", 201, { username: before.username, display_name: "Confirmed" }],
    ] as const) {
      const saved = await apiAs("user", method, "/api/auth/profile", changes);
      expect(saved.status).toBe(expectedStatus);
      expect(await account()).toEqual({
        status: 200,
        body: { ...before, ...changes },
      });
    }
  } finally {
    await apiAs("user", "PATCH", "/api/auth/profile", {
      display_name: before.display_name,
    });
  }
});
