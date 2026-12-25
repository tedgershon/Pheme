// Where a notification row leads. A badge award opens Rewards by its
// type, whatever its stored metadata holds; lifecycle and payout notices open
// their market; a system notice with no market stays plain text. Following a
// row closes the menu, and Delete beside it removes only that row.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

const bell = (page: Page) =>
  page
    .getByRole("banner")
    .getByRole("button", { name: /^Notifications(, \d+ unread)?$/ });
/** A per-test track: one award notice per track and tier is allowed. */
const track = () => `e2e-${crypto.randomUUID().slice(0, 8)}`;
// The open list's own heading.
const notificationList = (page: Page) =>
  page.getByRole("banner").getByText("Notifications", { exact: true });
const row = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ hasText: title });
const rewardsHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Rewards", exact: true });
const MARK_READ = "**/api/notifications/read";

interface SeedOptions {
  type: string;
  title: string;
  metadata: Record<string, unknown>;
}

async function seedNotification(
  { type, title, metadata }: SeedOptions,
  userId: string = ROLE_IDS.user,
) {
  const { data, error } = await serviceClient()
    .from("notifications")
    .insert({
      user_id: userId,
      type,
      title,
      body: "Seeded by the notification destination tests.",
      metadata,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not seed a notification: ${error.message}`);
  return data.id as string;
}

async function deleteNotifications(ids: string[]) {
  await serviceClient().from("notifications").delete().in("id", ids);
}

async function openNotifications(page: Page) {
  await expect(async () => {
    if (!(await notificationList(page).isVisible())) await bell(page).click();
    await expect(notificationList(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

async function expectRewardsWithMenuClosed(page: Page) {
  await expect(page).toHaveURL(/\/rewards$/);
  await expect(rewardsHeading(page)).toBeVisible();
  await expect(notificationList(page)).toHaveCount(0);
}

test("a badge award opens Rewards by click and by Enter, and closes the menu", async ({
  page,
  signInAs,
}) => {
  const tag = crypto.randomUUID().slice(0, 8);
  const award = `Badge earned: Sharp Eye ${tag}`;
  // Stored before awards linked anywhere: no track, tier or market.
  const legacy = `Badge earned: Lucky Guess ${tag}`;
  const ids: string[] = [];
  try {
    ids.push(
      await seedNotification({
        type: "badge_earned",
        title: award,
        metadata: { name: "Sharp Eye", track: track(), tier: 2 },
      }),
      await seedNotification({
        type: "badge_earned",
        title: legacy,
        metadata: {},
      }),
    );
    await signInAs("user");
    let readRequests = 0;
    await page.route(MARK_READ, (route) => {
      readRequests++;
      return route.continue();
    });
    await page.goto("/");
    // The menu marks rows read when it opens with unread ones counted.
    await expect(bell(page)).toHaveAccessibleName(/, \d+ unread$/);
    await openNotifications(page);

    // Opening the list still marks the user's notifications read.
    await expect(bell(page)).toHaveAccessibleName("Notifications");
    await expect(async () => {
      const { data } = await serviceClient()
        .from("notifications")
        .select("is_read")
        .in("id", ids);
      expect(data?.map((n) => n.is_read)).toEqual([true, true]);
    }).toPass();
    expect(readRequests).toBe(1);

    const link = row(page, award).getByRole("link");
    await expect(link).toHaveAttribute("href", "/rewards");
    await link.click();
    await expectRewardsWithMenuClosed(page);

    await page.goto("/");
    await openNotifications(page);
    const legacyLink = row(page, legacy).getByRole("link");
    await expect(legacyLink).toHaveAttribute("href", "/rewards");
    await legacyLink.focus();
    await page.keyboard.press("Enter");
    await expectRewardsWithMenuClosed(page);
    expect(readRequests).toBe(1);
  } finally {
    await deleteNotifications(ids);
  }
});

test("a count that resolves while open waits for the next open to mark read", async ({
  page,
  signInAs,
}) => {
  const title = `E2E unread ${crypto.randomUUID()}`;
  const id = await seedNotification({ type: "system", title, metadata: {} });
  let releaseCount!: () => void;
  const countGate = new Promise<void>((resolve) => {
    releaseCount = resolve;
  });
  let readRequests = 0;
  try {
    await signInAs("user");
    await page.route("**/api/notifications/unread-count", async (route) => {
      await countGate;
      await route.continue();
    });
    await page.route(MARK_READ, (route) => {
      readRequests++;
      if (readRequests === 1) return route.fulfill({ status: 503, json: {} });
      return route.continue();
    });
    await page.goto("/");
    await openNotifications(page);
    await expect(row(page, title)).toBeVisible();
    await expect(bell(page)).toHaveAccessibleName("Notifications");
    releaseCount();

    await expect(bell(page)).toHaveAccessibleName(/, \d+ unread$/);
    expect(readRequests).toBe(0);
    await page.getByRole("main").click({ position: { x: 0, y: 0 } });
    await expect(notificationList(page)).toHaveCount(0);
    expect(readRequests).toBe(0);

    await bell(page).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "The server sent an unexpected response." }),
    ).toBeVisible();
    await expect(bell(page)).toHaveAccessibleName(/, \d+ unread$/);
    expect(readRequests).toBe(1);
    const failed = await serviceClient()
      .from("notifications")
      .select("is_read")
      .eq("id", id)
      .single()
      .throwOnError();
    expect(failed.data?.is_read).toBe(false);

    await bell(page).click();
    await expect(notificationList(page)).toHaveCount(0);
    await bell(page).click();
    await expect(row(page, title)).toBeVisible();
    await expect(bell(page)).toHaveAccessibleName("Notifications");
    expect(readRequests).toBe(2);
    await expect(
      page.getByText("The server sent an unexpected response."),
    ).toHaveCount(0);
    const saved = await serviceClient()
      .from("notifications")
      .select("is_read")
      .eq("id", id)
      .single()
      .throwOnError();
    expect(saved.data?.is_read).toBe(true);
  } finally {
    releaseCount();
    await deleteNotifications([id]);
  }
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a tap on a badge award opens Rewards", async ({ page, signInAs }) => {
    const title = `Badge earned: Koi ${crypto.randomUUID().slice(0, 8)}`;
    const ids: string[] = [];
    try {
      ids.push(
        await seedNotification({
          type: "badge_earned",
          title,
          metadata: { name: "Koi", track: track(), tier: 2 },
        }),
      );
      await signInAs("user");
      await page.goto("/");
      await openNotifications(page);
      await row(page, title).getByRole("link").tap();
      await expectRewardsWithMenuClosed(page);
    } finally {
      await deleteNotifications(ids);
    }
  });
});

test("Delete on a badge award removes only that row and keeps the menu open", async ({
  page,
  signInAs,
}) => {
  const tag = crypto.randomUUID().slice(0, 8);
  const doomed = `Badge earned: Regular ${tag}`;
  const kept = `Badge earned: Casual Better ${tag}`;
  const ids: string[] = [];
  try {
    ids.push(
      await seedNotification({
        type: "badge_earned",
        title: doomed,
        metadata: { name: "Regular", track: track(), tier: 2 },
      }),
      await seedNotification({
        type: "badge_earned",
        title: kept,
        metadata: { name: "Casual Better", track: track(), tier: 1 },
      }),
    );
    await signInAs("user");
    await page.goto("/");
    await openNotifications(page);
    const url = page.url();

    const remove = row(page, doomed).getByRole("button", {
      name: "Delete notification",
      exact: true,
    });
    // Its own control, not part of the link beside it.
    await expect(row(page, doomed).getByRole("link")).toHaveCount(1);
    await expect(
      row(page, doomed).getByRole("link").getByRole("button"),
    ).toHaveCount(0);
    await remove.click();

    await expect(row(page, doomed)).toHaveCount(0);
    await expect(notificationList(page)).toBeVisible();
    await expect(row(page, kept).getByRole("link")).toHaveAttribute(
      "href",
      "/rewards",
    );
    expect(page.url()).toBe(url);
    const { data } = await serviceClient()
      .from("notifications")
      .select("id")
      .in("id", ids);
    expect(data?.map((n) => n.id)).toEqual([ids[1]]);
  } finally {
    await deleteNotifications(ids);
  }
});

test("review notifications switch the expanded proposal on the same page", async ({
  page,
  seedMarket,
  signInAs,
}) => {
  const first = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
  });
  await signInAs("admin");
  await page.goto(`/admin/review?marketId=${first.id}`);
  const approve = (marketId: string) =>
    page
      .locator(`#review-market-${marketId}`)
      .getByRole("button", { name: "Approve Market" });
  await expect(approve(first.id)).toBeVisible();

  const second = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
  });
  const id = await seedNotification(
    {
      type: "market_submitted",
      title: second.title,
      metadata: { market_id: second.id },
    },
    ROLE_IDS.admin,
  );
  try {
    await openNotifications(page);
    await row(page, second.title).getByRole("link").click();
    await expect(page).toHaveURL(`/admin/review?marketId=${second.id}`);
    await expect(approve(second.id)).toBeVisible();
    await expect(approve(first.id)).toHaveCount(0);
  } finally {
    await deleteNotifications([id]);
  }
});

test("a market notice opens its market and a system notice stays plain text", async ({
  page,
  seedMarket,
  signInAs,
}) => {
  const tag = crypto.randomUUID().slice(0, 8);
  const market = await seedMarket({
    title: `Will the Fence be repainted twice, round ${tag}?`,
  });
  const resolved = `Market resolved ${tag}`;
  const notice = `Scheduled maintenance ${tag}`;
  const ids: string[] = [];
  try {
    ids.push(
      await seedNotification({
        type: "market_resolved",
        title: resolved,
        metadata: { market_id: market.id },
      }),
      await seedNotification({ type: "system", title: notice, metadata: {} }),
    );
    await signInAs("user");
    await page.goto("/");
    await openNotifications(page);

    await expect(row(page, notice)).toBeVisible();
    await expect(row(page, notice).getByRole("link")).toHaveCount(0);
    await expect(
      row(page, notice).getByRole("button", { name: "Delete notification" }),
    ).toBeVisible();

    const link = row(page, resolved).getByRole("link");
    await expect(link).toHaveAttribute("href", `/markets/${market.slug}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/markets/${market.slug}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: market.title }),
    ).toBeVisible();
    await expect(notificationList(page)).toHaveCount(0);
  } finally {
    await deleteNotifications(ids);
  }
});

test("the notice from an ordinary close shows all resolution choices", async ({
  page,
  seedMarket,
  signInAs,
  apiAs,
}) => {
  const market = await seedMarket({
    creatorRole: "user",
    close_at: new Date(Date.now() - 60_000).toISOString(),
  });
  const { status, body } = await apiAs(
    "user",
    "GET",
    `/api/markets/${market.id}`,
  );
  expect(status).toBe(200);
  expect(body).toMatchObject({ status: "closed", proposed_outcome: null });

  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs("user");
  await page.goto("/");
  await openNotifications(page);

  const link = row(page, market.title).getByRole("link");
  await expect(link).toHaveAttribute("href", `/markets/${market.slug}`);
  const message = link.getByText(/Propose YES or NO/);
  await expect(message).toContainText("Start a 24-hour community vote");
  await expect(message).toContainText("72 hours after betting closed");
  expect(
    await message.evaluate((el) => el.scrollHeight <= el.clientHeight),
  ).toBe(true);
});
