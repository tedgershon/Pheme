import type { Page } from "@playwright/test";
import { expect, type SeededMarket, test } from "../fixtures";

// The Trending Markets carousel on /markets falls back to older open markets,
// then to public markets in any state, so it is empty only when nothing is
// publicly listed (#180). Every test starts from an empty markets table:
// fixtures delete their markets after each test.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function trending(page: Page) {
  return page.getByRole("region", { name: "Trending Markets" });
}

/** The card shows this market and links to its page. */
async function expectCard(page: Page, market: SeededMarket) {
  const card = trending(page).getByRole("link", { name: market.title });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("href", `/markets/${market.slug}`);
  return card;
}

test("falls back to older open markets by pool, four at most", async ({
  page,
  seedMarket,
}) => {
  const markets: SeededMarket[] = [];
  for (const [index, pool] of [0, 300, 500, 200, 400].entries()) {
    markets.push(
      await seedMarket({
        title: `Older open market ${index}`,
        created_at: ago((20 + index) * DAY),
        yes_pool_total: pool,
      }),
    );
  }
  const [empty, third, first, fourth, second] = markets;

  await page.goto("/markets");
  const carousel = trending(page);
  await expect(carousel.getByText("1 of 4")).toBeVisible();
  const next = carousel.getByRole("button", { name: "Next trending market" });
  for (const [index, market] of [first, second, third, fourth].entries()) {
    if (index > 0) await next.click();
    await expect(carousel.getByText(`${index + 1} of 4`)).toBeVisible();
    await expectCard(page, market);
  }
  await expect(next).toBeDisabled();
  await expect(carousel.getByText(empty.title)).toHaveCount(0);
  await expect(carousel.getByText("Closed")).toHaveCount(0);

  await (await expectCard(page, fourth)).click();
  await expect(page).toHaveURL(`/markets/${fourth.slug}`);
});

test("shows the newest public markets in their state when none is open", async ({
  page,
  seedMarket,
}) => {
  const resolved = await seedMarket({
    title: "Resolved fallback market",
    status: "resolved",
    resolved_outcome: "YES",
    resolved_at: ago(HOUR),
    created_at: ago(3 * DAY),
    close_at: ago(2 * DAY),
  });
  const closed = await seedMarket({
    title: "Closed fallback market",
    status: "closed",
    created_at: ago(2 * DAY),
    close_at: ago(HOUR),
  });
  const proposal = await seedMarket({
    title: "Private proposal",
    status: "pending_review",
    creatorRole: "user",
  });

  await page.goto("/markets");
  const carousel = trending(page);
  await expect(carousel.getByText("1 of 2")).toBeVisible();
  await expectCard(page, closed);
  await expect(carousel.getByText("Closed", { exact: true })).toBeVisible();

  await carousel.getByRole("button", { name: "Next trending market" }).click();
  await expectCard(page, resolved);
  await expect(carousel.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(carousel.getByText(proposal.title)).toHaveCount(0);

  await (await expectCard(page, resolved)).click();
  await expect(page).toHaveURL(`/markets/${resolved.slug}`);
});

test("says there are no markets only when none is publicly listed", async ({
  page,
  seedMarket,
  signInAs,
}) => {
  await seedMarket({ status: "pending_review", creatorRole: "user" });
  await seedMarket({ status: "denied", creatorRole: "user" });

  // Even the proposals' creator sees no private market in the carousel.
  await signInAs("user");
  await page.goto("/markets");
  const carousel = trending(page);
  await expect(carousel.getByText("No markets yet.")).toBeVisible();
  await expect(carousel.getByRole("alert")).toHaveCount(0);
});

test("tells a failed request apart from an empty list", async ({ page }) => {
  // Canned: the page's handling of a failure is under test, not its cause.
  await page.route("**/api/markets/trending?*", (route) =>
    route.fulfill({ status: 500, json: { detail: "unavailable" } }),
  );

  await page.goto("/markets");
  const carousel = trending(page);
  await expect(carousel.getByRole("alert")).toHaveText(
    "Trending markets are unavailable.",
  );
  await expect(carousel.getByText("No markets yet.")).toHaveCount(0);
});
