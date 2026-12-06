// The /admin landing page (#164): statistics, the queue links and their timers. Counts come from a shared database, so
// these tests check labels and lower bounds; the SQL suite checks exact counts.

import { expect, test } from "../fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;

test("queue links precede statistics and monitoring opens the Voting filter", async ({
  page,
  signInAs,
}) => {
  await signInAs("super_admin");
  await page.goto("/admin");
  const main = page.getByRole("main");

  const sections = main.getByRole("heading", { level: 2 });
  await expect(sections).toHaveText([
    "Market queues",
    "Users",
    "Platform activity",
  ]);
  await expect(main.getByText("Admins", { exact: true })).toBeVisible();

  // All time is the default; the closed-market label names the period.
  const allTime = main.getByRole("button", { name: "All time" });
  await expect(allTime).toHaveAttribute("aria-pressed", "true");
  await expect(main.getByText("Closed all time")).toBeVisible();
  await expect(main.getByText(/bets? · \d+ bettors?/)).toBeVisible();
  await main.getByRole("button", { name: "This week" }).click();
  await expect(main.getByText("Closed this week")).toBeVisible();
  await main.getByRole("button", { name: "This month" }).click();
  await expect(main.getByText("Closed this month")).toBeVisible();

  for (const name of [
    /^Review proposals: [\d,]+ markets?$/,
    /^Monitor disputes: [\d,]+ markets?$/,
    /^Resolve markets: [\d,]+ markets?$/,
  ]) {
    await expect(main.getByRole("link", { name })).toBeVisible();
  }
  await expect(main.getByText("Awaiting creator")).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Manage User Roles" }),
  ).toHaveAttribute("href", "/admin/users");

  await main.getByRole("link", { name: /^Monitor disputes/ }).click();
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
