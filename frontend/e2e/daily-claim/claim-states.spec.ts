// What the daily claim offers at each balance (#183): a full or partial claim
// under the 5,000 cap, and a disabled action with the reason once the cap is
// reached or today's claim is used, including while the popup is open. The
// first claim also checks the popup's view afterwards (#146): its confirmation,
// the link onward and the × as the only control left.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { countClaimRequests, popup, refetchAccount } from "./helpers";

test.use({ claimPopup: "live", hasTouch: true });

const CLAIM_BUTTON = /^Claim [\d,]+ Tartan Coins$/;

test.beforeEach(async ({ resetDailyClaim }) => {
  await resetDailyClaim("user");
});

/** Opens /markets with the browser clock fixed; the popup opens by itself. */
async function openWithPopup(page: Page, start: number) {
  await page.clock.setFixedTime(start);
  await page.goto("/markets");
  await expect(popup(page)).toBeVisible();
}

/** The claim action is greyed out and natively disabled, and no input sends a claim. */
async function expectClaimBlocked(
  page: Page,
  name: string,
  claims: { count: number },
) {
  const dialog = popup(page);
  const action = dialog.getByRole("button", { name, exact: true });
  await expect(action).toBeVisible();
  await expect(action).toBeDisabled();
  await expect(action).toHaveJSProperty("disabled", true);
  await expect(action).toHaveCSS("opacity", "0.5");
  await expect(dialog.getByRole("button", { name: CLAIM_BUTTON })).toHaveCount(
    0,
  );
  await expect(dialog.getByText(/Tartan Coins are ready/)).toHaveCount(0);

  await action.click({ force: true });
  await action.tap({ force: true });
  // The keyboard never reaches it: Tab only cycles through the other controls.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    await expect(action).not.toBeFocused();
  }
  await page.waitForTimeout(500);
  expect(claims.count).toBe(0);

  // The close control still works.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
}

test("a full 1,000-coin claim from the popup", async ({
  page,
  signInAs,
  setBalance,
}) => {
  await setBalance("user", 500);
  await signInAs("user");
  await openWithPopup(page, Date.now());
  const dialog = popup(page);
  await expect(dialog.getByRole("heading")).toHaveText(
    "1,000 Tartan Coins are ready",
  );
  await dialog
    .getByRole("button", { name: "Claim 1,000 Tartan Coins" })
    .click();
  await expect(dialog.getByRole("heading")).toHaveText("+1,000 Tartan Coins");
  await expect(dialog.getByText("Balance 1,500.")).toBeVisible();

  await expect(
    dialog.getByRole("link", { name: "Make a prediction" }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(1);
  await expect(dialog.getByRole("button")).toHaveCount(1);
  await expect(dialog.getByText(/See you tomorrow/)).toHaveCount(0);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a 200-coin claim at 4,800, the room left under the cap", async ({
  page,
  signInAs,
  setBalance,
}) => {
  await setBalance("user", 4_800);
  await signInAs("user");
  await openWithPopup(page, Date.now());
  const dialog = popup(page);
  await expect(dialog.getByRole("heading")).toHaveText(
    "200 Tartan Coins are ready",
  );
  await dialog.getByRole("button", { name: "Claim 200 Tartan Coins" }).click();
  await expect(dialog.getByRole("heading")).toHaveText("+200 Tartan Coins");
  await expect(dialog.getByText("Balance 5,000.")).toBeVisible();
});

for (const { balance, spend } of [
  { balance: 5_000, spend: "1,000" },
  { balance: 5_200, spend: "1,200" },
]) {
  test(`reaching ${balance.toLocaleString()} while the popup is open explains the cap and disables the claim`, async ({
    page,
    signInAs,
    setBalance,
  }) => {
    await setBalance("user", 500);
    await signInAs("user");
    const start = Date.now();
    await openWithPopup(page, start);
    const claims = countClaimRequests(page);

    // The balance changes elsewhere, before any claim is tried here.
    await setBalance("user", balance);
    await refetchAccount(page, start);

    const dialog = popup(page);
    await expect(dialog.getByRole("heading")).toHaveText(
      "Daily claim cap reached",
    );
    await expect(
      dialog.getByText(
        `Balance is at or above the 5,000 coin daily claim cap. Spend ${spend} Tartan Coins to claim the full 1,000.`,
      ),
    ).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expectClaimBlocked(page, "At the claim cap", claims);
  });
}

test("a claim used in another browser while the popup is open disables it without promising another today", async ({
  page,
  signInAs,
  setBalance,
  apiAs,
}) => {
  await setBalance("user", 500);
  await signInAs("user");
  const start = Date.now();
  await openWithPopup(page, start);
  const claims = countClaimRequests(page);

  expect((await apiAs("user", "POST", "/api/auth/claim-daily")).status).toBe(
    200,
  );
  await refetchAccount(page, start);

  const dialog = popup(page);
  await expect(dialog.getByRole("heading")).toHaveText(
    "Today's coins are claimed",
  );
  await expect(dialog.getByText(/claim the full|are ready/)).toHaveCount(0);
  await expectClaimBlocked(page, "Claimed today", claims);
});

test.describe("Portfolio", () => {
  test.use({ claimPopup: "quiet" });

  test("above the cap shows how much to spend and no claim button", async ({
    page,
    signInAs,
    setBalance,
  }) => {
    await setBalance("user", 5_200);
    await signInAs("user");
    await page.goto("/portfolio");
    await expect(
      page.getByText(
        "Spendable now · Balance is at or above the 5,000 coin daily claim cap. Spend 1,200 Tartan Coins to claim the full 1,000.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Daily Tartan Coins/ }),
    ).toHaveCount(0);
  });

  test("after today's claim offers none until tomorrow", async ({
    page,
    signInAs,
    setBalance,
    apiAs,
  }) => {
    await setBalance("user", 500);
    expect((await apiAs("user", "POST", "/api/auth/claim-daily")).status).toBe(
      200,
    );
    await signInAs("user");
    await page.goto("/portfolio");
    await expect(
      page.getByText("Spendable now · Claimed! Come back tomorrow."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Daily Tartan Coins/ }),
    ).toHaveCount(0);
  });
});
