// The /admin landing page (#164): statistics, the queue links and their timers. Counts come from a shared database, so
// these tests check labels and lower bounds; the SQL suite checks exact counts.

import { expect, test } from "../fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;

test("queue links precede statistics and monitoring opens the Voting filter", async ({
  page,
  signInAs,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs("super_admin");
  await page.goto("/admin");
  const main = page.getByRole("main");

  const sections = main.getByRole("heading", { level: 2 });
  await expect(sections).toHaveText([
    "Market queues",
    "Users",
    "Platform activity",
  ]);
  const users = main.getByRole("region", { name: "Users", exact: true });
  await expect(users.getByText("Admins", { exact: true })).toBeVisible();
  const legendColors = await users
    .locator('p [aria-hidden="true"]')
    .evaluateAll((dots) =>
      dots.map((dot) => getComputedStyle(dot).backgroundColor),
    );
  expect(new Set(legendColors).size).toBe(2);

  await expect(
    main.getByRole("link", { name: /^Review proposals/ }),
  ).toBeInViewport();
  await expect(
    main.getByRole("link", { name: /^Resolve markets/ }),
  ).toBeInViewport();

  const weekly = main.getByRole("button", { name: "This week" });
  await expect(weekly).toHaveAttribute("aria-pressed", "true");
  const activity = main.getByRole("region", { name: "Platform activity" });
  for (const range of ["This week", "All time", "This month"]) {
    const toggle = activity.getByRole("button", { name: range });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(activity.getByText("Open now", { exact: true })).toBeVisible();
    await expect(activity.getByText("Closed", { exact: true })).toBeVisible();
  }

  const queue = main.getByRole("region", { name: "Market queues" });
  const links = queue.getByRole("link");
  const titles = [
    "Review proposals",
    "Creator follow-up",
    "Monitor disputes",
    "Resolve markets",
  ];
  await expect(links).toHaveCount(titles.length);
  for (const [index, title] of titles.entries()) {
    await expect(links.nth(index)).toHaveAccessibleName(
      new RegExp(`^${title}: [\\d,]+ markets?$`),
    );
  }
  const monitor = queue.getByRole("link", { name: /^Monitor disputes/ });
  await expect(monitor).toHaveAccessibleDescription("View only");
  const cards = queue.getByRole("listitem");
  for (const [width, columns] of [
    [320, 1],
    [390, 2],
    [1280, 4],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    const boxes = await cards.evaluateAll((items) =>
      items.map((item) => {
        const { top, left } = item.getBoundingClientRect();
        return { top, left };
      }),
    );
    expect(new Set(boxes.map((box) => box.left)).size).toBe(columns);
    expect(new Set(boxes.map((box) => box.top)).size).toBe(4 / columns);
  }
  await expect(
    main.getByRole("link", { name: "Manage User Roles" }),
  ).toHaveAttribute("href", "/admin/users");

  await cards
    .filter({ has: page.getByRole("link", { name: /^Monitor disputes/ }) })
    .click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole("button", { name: "Voting" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goto("/admin/disputes");
  await expect(
    page.getByRole("button", { name: "All", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("an overdue proposal shows a red timer with a warning and its threshold on focus", async ({
  page,
  signInAs,
  seedMarket,
}) => {
  await seedMarket({
    status: "pending_review",
    creatorRole: "user",
    created_at: new Date(Date.now() - 4 * DAY_MS).toISOString(),
  });
  await signInAs("admin");
  await page.goto("/admin");
  const main = page.getByRole("main");

  await expect(
    main.getByRole("link", {
      name: /^Review proposals: [1-9][\d,]* markets?$/,
    }),
  ).toBeVisible();
  const timer = main.getByRole("button", {
    name: /^Oldest proposal has waited \d+ days, overdue$/,
  });
  await expect(timer).toBeVisible();
  await expect(timer).toHaveClass(/text-danger/);
  await timer.focus();
  await expect(page.getByText(/Flagged after 72 hours\./)).toBeVisible();
});

test("failed statistics are not shown as zero and the queue links still work", async ({
  page,
  signInAs,
}) => {
  await page.route("**/api/admin/dashboard/**", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        detail: { code: "INTERNAL_ERROR", message: "Failed." },
      }),
    }),
  );
  await signInAs("admin");
  await page.goto("/admin");
  const main = page.getByRole("main");

  await expect(
    main.getByRole("alert").filter({ hasText: "are unavailable." }),
  ).toHaveCount(3);
  await expect(
    main
      .getByRole("alert")
      .filter({ hasText: "Queue counts are unavailable." }),
  ).toBeVisible();
  await expect(main.getByText("Count unavailable")).toHaveCount(4);

  await main.getByRole("link", { name: /Review proposals/ }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Approve New Markets" }),
  ).toBeVisible();
});

test("a deadline refresh flags stale counts and refreshes the selected activity period after recovery", async ({
  page,
  signInAs,
}) => {
  await signInAs("admin");
  const start = Date.now();
  const generated = new Date(start).toISOString();
  const deadline = new Date(start + 5000).toISOString();
  let queueReads = 0;
  let recover = false;
  let settled = false;
  const empty = { count: 0, oldest_at: null };
  await page.clock.install({ time: new Date(start) });
  await page.route("**/api/admin/dashboard/queues", async (route) => {
    queueReads++;
    if (queueReads > 1 && !recover) {
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    settled = recover;
    await route.fulfill({
      json: {
        generated_at: settled ? deadline : generated,
        awaiting_approval: empty,
        awaiting_resolution: empty,
        awaiting_creator: empty,
        creator_follow_up: empty,
        disputes_to_monitor: settled
          ? { count: 0, next_deadline_at: null }
          : { count: 1, next_deadline_at: deadline },
        next_change_at: settled ? null : deadline,
      },
    });
  });
  await page.route("**/api/admin/dashboard/activity?*", (route) =>
    route.fulfill({
      json: {
        period: new URL(route.request().url()).searchParams.get("period"),
        period_start: null,
        generated_at: settled ? deadline : generated,
        users: { total: 2, users: 1, admins: 1 },
        markets: { total: 1, open_now: 0, closed_in_period: 1 },
        bets: {
          total: 1,
          active: settled ? 0 : 1,
          past: settled ? 1 : 0,
          bettors: 1,
        },
        tartan_coins_traded: 10,
      },
    }),
  );
  await page.goto("/admin");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("link", { name: "Monitor disputes: 1 market" }),
  ).toBeVisible();
  const review = main.getByRole("listitem").filter({
    has: page.getByRole("link", { name: "Review proposals: 0 markets" }),
  });
  await expect(review.getByText("0", { exact: true })).toHaveClass(
    /text-muted-foreground/,
  );
  await main.getByRole("button", { name: "This week" }).click();
  await expect(main.getByText("Closed", { exact: true })).toBeVisible();
  const pastBets = main.getByText("Past", { exact: true }).locator("..");
  await expect(pastBets).toContainText("0");
  await page.clock.runFor(5100);
  await expect.poll(() => queueReads).toBeGreaterThan(1);
  await page.clock.runFor(2000);
  const warning = main
    .getByRole("alert")
    .filter({ hasText: "refresh queue counts" });
  await expect(warning).toContainText("Last updated");
  await expect(warning.locator("time")).toHaveAttribute("datetime", generated);
  await expect(
    main.getByRole("link", { name: "Review proposals: 0 markets" }),
  ).toBeVisible();
  await expect(
    main.getByText("Deadline passed", { exact: true }),
  ).toBeVisible();

  recover = true;
  await main.getByRole("button", { name: "Retry" }).click();
  await expect(
    main.getByRole("link", { name: "Monitor disputes: 0 markets" }),
  ).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(pastBets).toContainText("1");
  await expect(main.getByRole("button", { name: "This week" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

for (const creatorTrack of ["resolve", "community-resolution"] as const) {
  test(`concurrent admin follow-up and creator ${creatorTrack} start one resolution`, async ({
    seedMarket,
    apiAs,
  }) => {
    const market = await seedMarket({
      status: "closed",
      creatorRole: "user",
      close_at: "2000-01-01T00:00:00Z",
    });
    const [admin, creator] = await Promise.all([
      apiAs("admin", "POST", `/api/admin/markets/${market.id}/propose`, {
        outcome: "NO",
        evidence: "Official score",
      }),
      apiAs(
        "user",
        "POST",
        `/api/markets/${market.id}/${creatorTrack}`,
        creatorTrack === "resolve" ? { outcome: "YES" } : undefined,
      ),
    ]);
    expect([admin.status, creator.status]).toEqual(
      admin.status === 200 ? [200, 400] : [409, 200],
    );
    const state = await apiAs("user", "GET", `/api/markets/${market.id}`);
    expect(state.body.status).toBe("pending_resolution");
    expect(state.body.proposed_outcome).toBe(
      admin.status === 200 ? "NO" : creatorTrack === "resolve" ? "YES" : null,
    );
    expect(Boolean(state.body.admin_proposer_id)).toBe(admin.status === 200);
  });
}
