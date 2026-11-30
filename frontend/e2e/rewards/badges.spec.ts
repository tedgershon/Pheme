// The CMU tier names and artwork on the Rewards page, and an equipped badge
// beside a leaderboard name (#134). Names and IDs come from the real badge
// catalog; only the points ranking is answered here, so the fixture account
// appears without settling markets.

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";

/** Heading, then each tier's name and artwork from tier 1 to tier 5. */
const TRACKS: [string, [string, string][]][] = [
  [
    "Steel Baron",
    [
      ["Mill Apprentice", "hammer"],
      ["Steelworker", "girder"],
      ["Mill Foreman", "hard-hat"],
      ["Mill Owner", "mill"],
      ["Andrew Carnegie", "top-hat"],
    ],
  ],
  [
    "Oracle",
    [
      ["Lucky Guess", "clover"],
      ["Sharp Eye", "eye"],
      ["Fortune Teller", "crystal-ball"],
      ["Clairvoyant", "moon-and-stars"],
      ["Kenneth C. Griffin", "miami"],
    ],
  ],
  [
    "Architect",
    [
      ["Market Maker", "market-maker"],
      ["Fence Painter", "painted-fence"],
      ["Booth Builder", "carnival-booth"],
      ["Trend Setter", "trend-up"],
      ["Market Maven", "mortarboard"],
    ],
  ],
  [
    "Degen",
    [
      ["Casual Better", "die"],
      ["Regular", "cards"],
      ["Enthusiast", "poker-chip"],
      ["Addicted", "slot-machine"],
      ["Degen", "rocket"],
    ],
  ],
  [
    "Whale",
    [
      ["Small Fish", "small-fish"],
      ["Koi", "koi"],
      ["Dolphin", "dolphin"],
      ["Orca", "orca"],
      ["Donner Whale", "spouting-whale"],
    ],
  ],
];

function trackCard(page: Page, heading: string): Locator {
  return page.locator('[data-slot="card"]').filter({
    has: page.locator('[data-slot="card-title"]', { hasText: heading }),
  });
}

// The fixture accounts are shared, so leave nothing equipped.
test.afterEach(async ({ apiAs }) => {
  await apiAs("user", "PATCH", "/api/auth/profile", { equipped_badges: {} });
});

test("Rewards lists each track's CMU tiers under its heading", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/rewards");

  // Each title is the track's emoji and then its heading.
  await expect(page.locator('[data-slot="card-title"]')).toHaveText(
    TRACKS.map(([heading]) => new RegExp(`${heading}$`)),
  );
  for (const [heading, tiers] of TRACKS) {
    const rows = trackCard(page, heading).getByRole("button");
    await expect(rows).toHaveCount(5);
    for (const [index, [name, art]] of tiers.entries()) {
      const row = rows.nth(index);
      await expect(row.locator("p").first()).toHaveText(
        new RegExp(`^${name.replace(".", "\\.")} \\(`),
      );
      await expect(row.locator("svg[data-badge-art]")).toHaveAttribute(
        "data-badge-art",
        art,
      );
    }
  }
  await expect(page.getByText(/to Andrew Carnegie/)).toBeVisible();
});

test("an equipped Booth Builder stays on the leaderboard after earning Trend Setter", async ({
  page,
  signInAs,
  seedMarket,
  apiAs,
}) => {
  // Five approved markets earn Architect tier 3.
  for (let i = 0; i < 5; i++) await seedMarket({ creatorRole: "user" });
  await signInAs("user");
  await page.goto("/rewards");

  const rows = trackCard(page, "Architect").getByRole("button");
  const booth = rows.nth(2);
  const trendSetter = rows.nth(3);
  const locked = rows.nth(4);
  await expect(booth).toContainText("Booth Builder");
  await expect(booth).toBeEnabled();
  await expect(locked).toContainText("Market Maven");
  await expect(locked).toBeDisabled();
  // Earned art sits on the tier color; locked art on the muted surface.
  await expect(
    booth.locator("svg[data-badge-art] > :first-child"),
  ).toHaveAttribute("fill", /^#/);
  await expect(
    locked.locator("svg[data-badge-art] path").first(),
  ).toHaveAttribute("fill", "var(--color-muted)");

  await booth.click();
  await expect(booth).toContainText("Showing on leaderboard");

  // At ten approved markets the user's earned Architect row advances to tier 4.
  for (let i = 0; i < 5; i++) await seedMarket({ creatorRole: "user" });
  await page.reload();
  await expect(trendSetter).toBeEnabled();
  await expect(booth).toContainText("Showing on leaderboard");
  const earned = await apiAs(
    "user",
    "GET",
    `/api/rewards/badges/${ROLE_IDS.user}`,
  );
  expect(earned.body).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ track: "architect", tier: 4 }),
    ]),
  );

  const me = await apiAs("user", "GET", "/api/auth/me");
  const equipped = (me.body as { equipped_badges: Record<string, string> })
    .equipped_badges;
  expect(Object.keys(equipped)).toEqual(["architect"]);

  await page.route("**/api/leaderboard/points?*", (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).searchParams.get("period") === "all_time"
          ? [
              {
                rank: 1,
                id: ROLE_IDS.user,
                andrew_id: "test-user",
                display_name: "Test user",
                avatar_url: null,
                points: 50,
                equipped_badges: equipped,
              },
            ]
          : [],
    }),
  );
  await page.goto("/leaderboard");
  // This week's board is prefetched on the server; All time loads in the browser.
  await page.getByRole("button", { name: "All time" }).click();

  const badge = page
    .locator('section[aria-labelledby="podium-heading"]')
    .getByRole("img", { name: "Booth Builder", exact: true });
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute("title", "Booth Builder");
  const art = badge.locator("svg");
  await expect(art).toHaveAttribute("data-badge-art", "carnival-booth");
  await expect(art).toHaveAttribute("width", "20");
});
