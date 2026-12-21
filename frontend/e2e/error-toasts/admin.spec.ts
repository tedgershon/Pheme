// Error messages from the admin pages: market review, market resolution and
// user roles. Each test makes the real backend reject the action and checks the
// message the page shows: the exact text, and no raw error text.

import type { Page } from "@playwright/test";
import { expect, test } from "../controls/market-states";
import { ROLE_IDS } from "../support/local-stack";
import { openResolveCard } from "../support/resolve-queue";
import { serviceClient } from "../support/supabase";
import {
  actAndAwaitResponse,
  changeRequest,
  errorAlert,
  expectSafeMessage,
} from "./helpers";

const REVIEW = {
  method: "POST",
  path: /^\/api\/admin\/markets\/[^/]+\/review$/,
};
const ADMIN_RESOLVE = {
  method: "POST",
  path: /^\/api\/admin\/markets\/[^/]+\/resolve$/,
};
const SET_ROLE = {
  method: "PUT",
  path: /^\/api\/admin\/users\/[^/]+\/role$/,
};

/** Opens /admin/review with the pending market's row expanded. */
async function openReview(page: Page, marketId: string, title: string) {
  await page.goto(`/admin/review?marketId=${marketId}`);
  const row = page.locator(`#review-market-${marketId}`);
  await expect(row).toContainText(title);
  return row;
}

function approve(page: Page, row: ReturnType<Page["locator"]>) {
  return actAndAwaitResponse(page, REVIEW, async () => {
    await row.getByRole("button", { name: "Approve Market" }).click();
  });
}

/** Searches for the fixture user, whose row has a Promote to Admin button. */
async function searchForUser(page: Page) {
  await page.goto("/admin/users");
  const row = page.getByRole("row", { name: /test-user/ });
  await expect(async () => {
    await page.getByPlaceholder("Search by Andrew ID...").fill("test-user");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass();
  return row;
}

function promote(page: Page, row: ReturnType<Page["locator"]>) {
  return actAndAwaitResponse(page, SET_ROLE, async () => {
    await row.getByRole("button", { name: "Promote to Admin" }).click();
  });
}

test("ADMIN_REQUIRED → 'Admin access required.'", async ({
  page,
  signInAs,
  seedMarket,
  accessTokenFor,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
  });
  await signInAs("admin");
  // The page is the admin's; the server sees a regular user.
  await changeRequest(page, REVIEW, { token: await accessTokenFor("user") });
  const row = await openReview(page, market.id, market.title);

  const response = await approve(page, row);

  expect(response.status()).toBe(403);
  await expectSafeMessage(page, "Admin access required.");
});

test("SUPER_ADMIN_REQUIRED → 'Super admin access required.'", async ({
  page,
  signInAs,
  accessTokenFor,
}) => {
  await signInAs("super_admin");
  // Only the role change is sent as a plain admin; the search is the real one.
  await changeRequest(page, SET_ROLE, { token: await accessTokenFor("admin") });
  try {
    const row = await searchForUser(page);

    const response = await promote(page, row);

    expect(response.status()).toBe(403);
    await expectSafeMessage(page, "Super admin access required.");
  } finally {
    await serviceClient()
      .from("profiles")
      .update({ role: "user" })
      .eq("id", ROLE_IDS.user);
  }
});

test("ADMIN_CANNOT_CHANGE_OWN_ROLE → 'Cannot change your own role.'", async ({
  page,
  signInAs,
}) => {
  await signInAs("super_admin");
  // The page offers a role change for the fixture user; the request names the
  // super admin's own account instead.
  await changeRequest(page, SET_ROLE, {
    path: `/api/admin/users/${ROLE_IDS.super_admin}/role`,
  });
  try {
    const row = await searchForUser(page);

    const response = await promote(page, row);

    expect(response.status()).toBe(400);
    await expectSafeMessage(page, "Cannot change your own role.");
  } finally {
    await serviceClient()
      .from("profiles")
      .update({ role: "super_admin" })
      .eq("id", ROLE_IDS.super_admin);
    await serviceClient()
      .from("profiles")
      .update({ role: "user" })
      .eq("id", ROLE_IDS.user);
  }
});

test("MARKET_NOT_PENDING_REVIEW → 'Market is not pending review.'", async ({
  page,
  signInAs,
  seedMarket,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
  });
  await signInAs("admin");
  const row = await openReview(page, market.id, market.title);

  // Another admin approves the market while this page is open.
  const { error } = await serviceClient()
    .from("markets")
    .update({ status: "open" })
    .eq("id", market.id);
  expect(error).toBeNull();

  const response = await approve(page, row);

  // The queue refetch runs before the failure is reported and takes the market
  // out of the queue, so the message must outlive the row: the page shows it
  // above the queue instead.
  expect(response.status()).toBe(400);
  await expect(row).toBeHidden();
  await expect(
    page.getByText(`Could not review “${market.title}”`),
  ).toBeVisible();
  await expectSafeMessage(page, "Market is not pending review.");
});

test("a resolution failure stays visible when the admin opens another market", async ({
  page,
  signInAs,
  marketIn,
  accessTokenFor,
}) => {
  const first = await marketIn("admin_review", { creator: "user" });
  const second = await marketIn("admin_review", { creator: "user" });
  await signInAs("admin");
  await page.goto("/admin/resolve");
  const firstCard = await openResolveCard(page, first.id, first.title);
  const secondPanel = page.locator(`#resolve-panel-${second.id}`);

  // Hold the POST until the second panel is open, then let the API reject it.
  await changeRequest(page, ADMIN_RESOLVE, {
    token: await accessTokenFor("user"),
  });
  await page.route(
    `**/api/admin/markets/${first.id}/resolve`,
    async (route) => {
      if (route.request().method() === "POST") await secondPanel.waitFor();
      await route.fallback();
    },
  );

  await firstCard.getByRole("button", { name: "Resolve YES" }).click();
  const response = await actAndAwaitResponse(page, ADMIN_RESOLVE, async () => {
    await firstCard.getByRole("button", { name: "Confirm" }).click();
    await openResolveCard(page, second.id, second.title);
  });
  expect(response.status()).toBe(403);
  const heading = page.getByText(`Could not resolve “${first.title}”`);
  await expect(heading).toBeVisible();
  await expectSafeMessage(page, "Admin access required.");
  await expect(firstCard.getByRole("alert")).toHaveCount(0);

  await openResolveCard(page, first.id, first.title);
  await expect(heading).toBeHidden();
  await expect(firstCard.getByRole("alert")).toBeVisible();
  await expectSafeMessage(page, "Admin access required.");
});

test("MARKET_ALREADY_RESOLVED on /admin/resolve → 'Market is already resolved.'", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("admin_review", { creator: "user" });
  await signInAs("admin");
  await page.goto("/admin/resolve");
  const card = await openResolveCard(page, market.id, market.title);
  await expect(card).toContainText(market.title);

  // Another admin settles the market while this page is open.
  const { error } = await serviceClient()
    .from("markets")
    .update({ status: "resolved", resolved_outcome: "YES" })
    .eq("id", market.id);
  expect(error).toBeNull();

  await card.getByRole("button", { name: "Resolve YES" }).click();
  const response = await actAndAwaitResponse(page, ADMIN_RESOLVE, async () => {
    await card.getByRole("button", { name: "Confirm" }).click();
  });

  // As on /admin/review, the refetch removes the card before the failure is
  // reported, so the page shows the message above the queue.
  expect(response.status()).toBe(400);
  await expect(card).toBeHidden();
  await expect(
    page.getByText(`Could not resolve “${market.title}”`),
  ).toBeVisible();
  await expectSafeMessage(page, "Market is already resolved.");
});

const BACKROLL = {
  method: "POST",
  path: /^\/api\/admin\/markets\/[^/]+\/backroll$/,
};
const BACKROLL_DONE =
  "Backroll complete: 1 bet(s) cancelled, 10 Tartan Coin(s) refunded.";

/** Opens the market's backroll panel with a cutoff entered. */
async function openBackroll(
  page: Page,
  market: { slug: string; title: string },
) {
  await page.goto(`/markets/${market.slug}`);
  await expect(page.getByRole("heading", { name: market.title })).toBeVisible();
  const cutoff = page.getByLabel("Cutoff Date/Time");
  const execute = page.getByRole("button", {
    name: "Execute Backroll",
    exact: true,
  });
  // An input filled before hydration loses the change, so retry until it sticks.
  await expect(async () => {
    await cutoff.fill("");
    await cutoff.fill("2026-01-01T12:00");
    await expect(execute).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  return execute;
}

/** Opens the confirmation and confirms it, returning the backroll response. */
async function confirmBackroll(page: Page) {
  await page
    .getByRole("button", { name: "Execute Backroll", exact: true })
    .click();
  await expect(page.getByText("Confirm Backroll")).toBeVisible();
  // The confirmation renders before the page content, so its button is first.
  const confirm = page
    .getByRole("button", { name: "Execute Backroll", exact: true })
    .first();
  return actAndAwaitResponse(page, BACKROLL, () => confirm.click());
}

async function expectBackrollDone(page: Page) {
  await expect(page.getByText(BACKROLL_DONE)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Backroll Complete", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Cutoff Date/Time")).toBeHidden();
  await expect(
    page.getByLabel("Also close market at cutoff date"),
  ).toBeHidden();
  await expect(page.getByText(/^Cutoff: /)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Execute Backroll", exact: true }),
  ).toHaveCount(0);
}

test("a failed backroll can be retried; a successful one stays disabled after refresh and for other admins", async ({
  page,
  signInAs,
  marketIn,
  accessTokenFor,
}) => {
  const market = await marketIn("open", {
    creator: "user",
    bettors: ["admin"],
  });
  await signInAs("admin");
  // The first attempt reaches the server as a regular user and is refused.
  await changeRequest(page, BACKROLL, {
    token: await accessTokenFor("user"),
    times: 1,
  });
  const execute = await openBackroll(page, market);
  // Leave the market open: the backroll still counts as the market's one.
  await page.getByLabel("Also close market at cutoff date").uncheck();

  const failed = await confirmBackroll(page);

  expect(failed.status()).toBe(403);
  await expectSafeMessage(page, "Admin access required.");
  await expect(execute).toBeEnabled();

  const retried = await confirmBackroll(page);

  expect(retried.status()).toBe(200);
  await expectBackrollDone(page);
  await expect(errorAlert(page)).toHaveCount(0);

  await page.reload();
  await expectBackrollDone(page);

  await signInAs("super_admin");
  await page.goto(`/markets/${market.slug}`);
  await expectBackrollDone(page);
});

test("MARKET_ALREADY_BACKROLLED → 'This market has already been backrolled.'", async ({
  page,
  signInAs,
  marketIn,
  apiAs,
  getBalance,
}) => {
  const market = await marketIn("open", {
    creator: "user",
    bettors: ["admin"],
  });
  const before = await getBalance("admin");
  await signInAs("admin");
  await openBackroll(page, market);
  const balance = (amount: number) =>
    page.getByRole("link", {
      name: `Coin balance: ${amount.toLocaleString("en-US")} Tartan Coins`,
    });
  const activity = page.locator("section", {
    has: page.getByRole("heading", { name: "Recent activity" }),
  });
  await expect(balance(before)).toBeVisible();
  await expect(activity.getByText("You", { exact: true })).toBeVisible();

  // Another admin backrolls the market while this page is open.
  const other = await apiAs(
    "super_admin",
    "POST",
    `/api/admin/markets/${market.id}/backroll`,
    { cutoff_date: market.created_at, close_market: true },
  );
  expect(other.status).toBe(200);

  const response = await confirmBackroll(page);

  // The refetch after the refusal shows the other admin's result, including
  // this admin's refunded bet (#228).
  expect(response.status()).toBe(409);
  await expectSafeMessage(page, "This market has already been backrolled.");
  await expectBackrollDone(page);
  await expect(balance(before + 10)).toBeVisible();
  await expect(activity.getByText("No activity yet.")).toBeVisible();
});

test("CREATOR_FOLLOW_UP_UNAVAILABLE when the creator acts while the form is open", async ({
  page,
  seedMarket,
  signInAs,
  apiAs,
}) => {
  const market = await seedMarket({
    status: "closed",
    creatorRole: "user",
    close_at: "2000-01-01T00:00:00Z",
  });
  await signInAs("admin");
  await page.goto("/admin/creator-follow-up");
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: market.title }) });
  await row.getByRole("button", { name: "Propose outcome" }).click();
  await row.getByRole("radio", { name: "NO" }).check();
  await row.getByRole("textbox", { name: "Evidence" }).fill("Official score");
  const creator = await apiAs(
    "user",
    "POST",
    `/api/markets/${market.id}/resolve`,
    { outcome: "YES" },
  );
  expect(creator.status).toBe(200);
  const response = await actAndAwaitResponse(
    page,
    { method: "POST", path: `/api/admin/markets/${market.id}/propose` },
    () => row.getByRole("button", { name: "Submit proposal" }).click(),
  );
  expect(response.status()).toBe(409);
  await expectSafeMessage(
    page,
    "This market is no longer available for creator follow-up.",
  );
});

test("PROPOSER_RESTRICTED when the submitting admin proposed the outcome", async ({
  page,
  marketIn,
  signInAs,
  accessTokenFor,
}) => {
  const market = await marketIn("admin_review", { creator: "user" });
  const { error } = await serviceClient()
    .from("markets")
    .update({
      admin_proposer_id: ROLE_IDS.admin,
      admin_proposer_name: "Test admin",
      proposal_evidence: "Official score",
    })
    .eq("id", market.id);
  expect(error).toBeNull();
  await signInAs("super_admin");
  await page.goto("/admin/resolve");
  const card = await openResolveCard(page, market.id, market.title);
  await changeRequest(page, ADMIN_RESOLVE, {
    token: await accessTokenFor("admin"),
  });
  await card.getByRole("button", { name: "Resolve YES" }).click();
  const response = await actAndAwaitResponse(page, ADMIN_RESOLVE, () =>
    card.getByRole("button", { name: "Confirm" }).click(),
  );
  expect(response.status()).toBe(403);
  await expectSafeMessage(
    page,
    "Another participant must review your proposal.",
  );
});
