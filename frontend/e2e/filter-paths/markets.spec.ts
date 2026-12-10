// Shareable Markets filter paths (#133): /markets for All and
// /markets/<category> for each topic. Each case changes and clears the filter,
// walks Back and Forward, reloads and opens the link in a new tab. The sort
// order and the pop-up itself are covered in section-filters/.

import type { Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";
import {
  CATEGORY_OPTIONS,
  expectPath,
  joinPath,
  navLink,
  otherCategory,
  TOPIC_OPTIONS,
  type TopicOption,
} from "../support/filter-paths";
import {
  applyFilters,
  filterButton,
  openFilters,
} from "../support/section-filters";

const ALL = TOPIC_OPTIONS[0];

const choose = (page: Page, topic: TopicOption) =>
  applyFilters(page, "markets", { choices: [["Topic", topic.label]] });
const openMarkets = (page: Page) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: /^Open Markets/ }),
  });
const card = (page: Page, market: SeededMarket) =>
  openMarkets(page).getByRole("link").filter({ hasText: market.title });

const marketsPath = (topic: TopicOption) => joinPath("/markets", topic.slug);

/** The path, the filters named and the open markets all match `topic`. */
async function expectView(
  page: Page,
  topic: TopicOption,
  shown: SeededMarket[],
  hidden: SeededMarket[],
) {
  await expectPath(page, marketsPath(topic));
  await expect(filterButton(page, "markets")).toHaveAccessibleName(
    topic === ALL ? "Filter markets" : "Filter markets, 1 active",
  );
  await expect(page.getByText(/^Showing: /)).toHaveText(
    topic === ALL ? [] : [new RegExp(`^Showing: ${topic.label}\\.`)],
  );
  for (const market of shown) await expect(card(page, market)).toBeVisible();
  for (const market of hidden) await expect(card(page, market)).toHaveCount(0);
  await expect(navLink(page, "Markets")).toHaveAttribute(
    "aria-current",
    "page",
  );
}

test("the filter offers All and every category and shows the current one", async ({
  page,
}) => {
  for (const current of [ALL, CATEGORY_OPTIONS[2]]) {
    await page.goto(marketsPath(current));
    const popup = await openFilters(page, "markets");
    const chips = popup
      .getByRole("group", { name: "Topic" })
      .getByRole("button");
    await expect(chips).toHaveText(TOPIC_OPTIONS.map((t) => t.label));
    await expect(chips.and(popup.locator('[aria-pressed="true"]'))).toHaveText([
      current.label,
    ]);
  }
});

for (const topic of CATEGORY_OPTIONS) {
  const path = marketsPath(topic);

  test(`${topic.label} opens at ${path}`, async ({
    page,
    context,
    seedMarket,
  }) => {
    const inTopic = await seedMarket({ categories: [topic.label] });
    const elsewhere = await seedMarket({
      categories: [otherCategory(topic).label],
    });
    const uncategorized = await seedMarket();
    const everything = [inTopic, elsewhere, uncategorized];
    const others = [elsewhere, uncategorized];

    await page.goto("/markets");
    await expectView(page, ALL, everything, []);

    // Choosing the topic adds a history entry; Back and Forward walk it.
    await choose(page, topic);
    await expectView(page, topic, [inTopic], others);
    await page.goBack();
    await expectView(page, ALL, everything, []);
    await page.goForward();
    await expectView(page, topic, [inTopic], others);

    // Clearing the filter from the keyboard adds one too.
    await page
      .getByRole("button", { name: "Clear filters for markets" })
      .press("Enter");
    await expectView(page, ALL, everything, []);
    await page.goBack();
    await expectView(page, topic, [inTopic], others);
    await page.goForward();
    await expectView(page, ALL, everything, []);
    await page.goBack();
    await expectView(page, topic, [inTopic], others);

    await page.reload();
    await expectView(page, topic, [inTopic], others);

    const tab = await context.newPage();
    await tab.goto(path);
    await expectView(tab, topic, [inTopic], others);
    await tab.close();
  });
}

test("All opens at /markets with uncategorized markets and no topic badge", async ({
  page,
  context,
  seedMarket,
}) => {
  const sports = CATEGORY_OPTIONS.find((t) => t.label === "Sports");
  if (!sports) throw new Error("Sports is a category");
  const topical = await seedMarket({ categories: [sports.label] });
  const uncategorized = await seedMarket();
  const everything = [topical, uncategorized];

  await page.goto(marketsPath(sports));
  await expectView(page, sports, [topical], [uncategorized]);
  await choose(page, ALL);
  await expectView(page, ALL, everything, []);
  await expect(card(page, topical).getByText(sports.label)).toBeVisible();
  for (const option of CATEGORY_OPTIONS) {
    await expect(
      card(page, uncategorized).getByText(option.label, { exact: true }),
    ).toHaveCount(0);
  }

  await page.goBack();
  await expectView(page, sports, [topical], [uncategorized]);
  await page.goForward();
  await expectView(page, ALL, everything, []);

  await page.reload();
  await expectView(page, ALL, everything, []);
  const tab = await context.newPage();
  await tab.goto("/markets");
  await expectView(tab, ALL, everything, []);
  await tab.close();
});

test("/markets/all redirects to /markets on the server", async ({
  page,
  request,
}) => {
  const response = await request.get("/markets/all", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(new URL(response.headers().location, response.url()).pathname).toBe(
    "/markets",
  );
  await page.goto("/markets/all");
  await expectView(page, ALL, [], []);
});

test("the create form and market detail keep their paths", async ({
  page,
  seedMarket,
  signInAs,
}) => {
  const market = await seedMarket();
  await page.goto(`/markets/${market.slug}`);
  await expect(
    page.getByRole("heading", { level: 1, name: market.title }),
  ).toBeVisible();
  await expect(filterButton(page, "markets")).toHaveCount(0);

  await signInAs("user");
  await page.goto("/markets/create");
  await expect(
    page.getByRole("heading", { level: 1, name: "Create a Market" }),
  ).toBeVisible();
  await expect(filterButton(page, "markets")).toHaveCount(0);
});
