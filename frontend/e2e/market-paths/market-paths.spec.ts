// Readable market paths (#138, #162). A market opens at /markets/<slug>, where
// the database makes the slug from the title and shortens long ones; market
// lists, portfolios and notifications link there. Identical titles, titles
// that name another /markets path and titles with no letters still get their
// own page, and /markets/<uuid> links from before slugs redirect to the slug
// path under the usual visibility rules.

import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";
import { CATEGORY_OPTIONS, expectPath } from "../support/filter-paths";
import { ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

/** The market's own page, at its slug path. */
async function expectMarketPage(page: Page, market: SeededMarket) {
  await expectPath(page, `/markets/${market.slug}`);
  await expect(heading(page, market.title)).toBeVisible();
  await expect(page.getByText(String(market.description))).toBeVisible();
}

/** A title no other test uses, and the slug the database gives it. */
function uniqueTitle(words: string) {
  const tag = randomUUID().slice(0, 8);
  return {
    title: `${words} ${tag}?`,
    slug: `${words.toLowerCase().replaceAll(" ", "-")}-${tag}`,
  };
}

test("a market card opens the market at its slug path", async ({
  page,
  context,
  seedMarket,
}) => {
  const { title, slug } = uniqueTitle("Will the Fence be painted");
  const market = await seedMarket({ title, description: "Fence fixture." });
  expect(market.slug).toBe(slug);

  await page.goto("/markets");
  await page
    .getByRole("link")
    .filter({ hasText: market.title })
    .first()
    .click();
  await expectMarketPage(page, market);

  await page.reload();
  await expectMarketPage(page, market);

  const tab = await context.newPage();
  await tab.goto(`/markets/${market.slug}`);
  await expectMarketPage(tab, market);
  await tab.close();
});

test("a long title's short slug opens from lists, portfolios and notifications", async ({
  page,
  seedMarket,
  seedBet,
  signInAs,
}) => {
  // #162: the slug drops the framing and filler but keeps the year, so the
  // two markets differ only by it. "x" keeps the tag from reading as a number.
  const tag = `x${randomUUID().slice(0, 8)}`;
  const title = (year: number) =>
    `Will a fraternity or sorority booth win Overall at Carnival ${year}, round ${tag}?`;
  const older = await seedMarket({
    title: title(2026),
    description: "The 2026 booth.",
  });
  const market = await seedMarket({
    title: title(2027),
    description: "The 2027 booth.",
  });
  expect([older.slug, market.slug]).toEqual([
    `greek-booth-win-overall-carnival-2026-round-${tag}`,
    `greek-booth-win-overall-carnival-2027-round-${tag}`,
  ]);

  await page.goto("/markets");
  await page
    .getByRole("link")
    .filter({ hasText: market.title })
    .first()
    .click();
  await expectMarketPage(page, market);

  await seedBet(market, { role: "user", side: "YES" });
  const { error } = await serviceClient()
    .from("notifications")
    .insert({
      user_id: ROLE_IDS.user,
      type: "system",
      title: `Booth market ${tag}`,
      body: "Seeded by the browser test fixtures.",
      metadata: { market_id: market.id },
    });
  if (error) throw new Error(`Could not seed a notification: ${error.message}`);
  await signInAs("user");

  await page.goto("/portfolio");
  await page
    .getByRole("link")
    .filter({ hasText: market.title })
    .first()
    .click();
  await expectMarketPage(page, market);

  await page.getByRole("button", { name: /^Notifications/ }).click();
  await page
    .getByRole("link")
    .filter({ hasText: `Booth market ${tag}` })
    .click();
  await expectMarketPage(page, market);
});

test("markets with identical titles each open their own page", async ({
  page,
  seedMarket,
}) => {
  const { title, slug } = uniqueTitle("Will Buggy finals be rained out");
  const first = await seedMarket({ title, description: "The first twin." });
  const second = await seedMarket({ title, description: "The second twin." });
  expect([first.slug, second.slug]).toEqual([slug, `${slug}-2`]);

  for (const market of [first, second]) {
    await page.goto(`/markets/${market.slug}`);
    await expectMarketPage(page, market);
  }
});

test("titles that name another /markets path get their own page", async ({
  page,
  seedMarket,
  signInAs,
}) => {
  const reserved = [
    ...CATEGORY_OPTIONS.map((t) => ({ title: t.label, segment: t.slug })),
    { title: "Create", segment: "create" },
    { title: "All", segment: "all" },
  ];
  for (const { title, segment } of reserved) {
    const market = await seedMarket({ title, description: `Titled ${title}.` });
    expect(market.slug).toMatch(new RegExp(`^${segment}-\\d+$`));
    await page.goto(`/markets/${market.slug}`);
    await expectMarketPage(page, market);
  }

  // The paths those titles would have taken still do their own jobs.
  for (const { label, slug } of CATEGORY_OPTIONS) {
    await page.goto(`/markets/${slug}`);
    await expect(heading(page, "Markets")).toBeVisible();
    await expect(
      page
        .getByTestId("category-filter")
        .getByRole("button", { name: label, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  await page.goto("/markets/all");
  await expectPath(page, "/markets");
  await signInAs("user");
  await page.goto("/markets/create");
  await expect(heading(page, "Create a Market")).toBeVisible();
});

test("a title without letters or digits still gets a working page", async ({
  page,
  seedMarket,
}) => {
  const market = await seedMarket({
    title: "???",
    description: "No letters at all.",
  });
  expect(market.slug).toMatch(/^market(-\d+)?$/);
  await page.goto(`/markets/${market.slug}`);
  await expectMarketPage(page, market);
});

test("a /markets/<uuid> link redirects to the slug path", async ({
  page,
  request,
  seedMarket,
}) => {
  const market = await seedMarket({ description: "Legacy link fixture." });
  const response = await request.get(`/markets/${market.id}`, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(308);
  expect(new URL(response.headers().location, response.url()).pathname).toBe(
    `/markets/${market.slug}`,
  );

  for (const id of [market.id, market.id.toUpperCase()]) {
    await page.goto(`/markets/${id}`);
    await expectMarketPage(page, market);
  }
});

test("a private market's links open only for those who can see it", async ({
  page,
  request,
  seedMarket,
  signInAs,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    creatorRole: "user",
    description: "Private proposal fixture.",
  });

  // Signed out, neither link opens it, and the UUID link reveals no slug.
  const response = await request.get(`/markets/${market.id}`, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).not.toContain(market.slug);
  for (const path of [`/markets/${market.id}`, `/markets/${market.slug}`]) {
    await page.goto(path);
    await expect(heading(page, "Market not found")).toBeVisible();
    await expectPath(page, path);
  }

  // Its creator follows either link to the slug path.
  await signInAs("user");
  for (const path of [`/markets/${market.id}`, `/markets/${market.slug}`]) {
    await page.goto(path);
    await expectMarketPage(page, market);
  }
  await page.reload();
  await expectMarketPage(page, market);
});
