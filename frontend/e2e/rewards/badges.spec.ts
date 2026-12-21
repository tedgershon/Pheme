// Tier layout and badge selection on Rewards and across the leaderboard.

import type { Locator, Page } from "@playwright/test";
import type { RewardsResponse } from "@/lib/types";
import { expect, test } from "../fixtures";
import { ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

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

const tooltip = (page: Page) => page.locator('[data-slot="tooltip"]');

async function expectTooltipUnderIcon(label: Locator, icon: Locator) {
  await expect(async () => {
    const [iconBox, labelBox] = await Promise.all([
      icon.boundingBox(),
      label.boundingBox(),
    ]);
    if (!iconBox || !labelBox) throw new Error("Icon or tooltip is hidden");

    const iconCenter = iconBox.x + iconBox.width / 2;
    const labelCenter = labelBox.x + labelBox.width / 2;
    const horizontalOffset = labelCenter - iconCenter;
    expect(horizontalOffset).toBeGreaterThanOrEqual(-7);
    expect(horizontalOffset).toBeLessThanOrEqual(-5);
    expect(labelBox.y - iconBox.y - iconBox.height).toBeCloseTo(8, 0);
  }).toPass({ timeout: 5_000 });
}

function trackCard(page: Page, heading: string): Locator {
  return page.locator('[data-slot="card"]').filter({
    has: page.locator('[data-slot="card-title"]', { hasText: heading }),
  });
}

// The fixture accounts are shared, so leave nothing equipped.
test.afterEach(async ({ apiAs }) => {
  await apiAs("user", "PATCH", "/api/auth/profile", { equipped_badges: {} });
});

test("Rewards fits the tier names, artwork and earned controls at each width", async ({
  page,
  signInAs,
}) => {
  // Use the real catalog and copy with fixed progress for each layout.
  await page.route("**/api/rewards", async (route) => {
    const response = await route.fetch();
    const rewards: RewardsResponse = await response.json();
    for (const track of rewards.tracks) {
      track.current_tier = 0;
      track.current_value = track.track === "oracle" ? 2 : 0;
      if (track.track === "steel_baron") {
        track.current_tier = track.max_tier;
        track.current_value = track.tiers.at(-1)?.threshold ?? 0;
      }
    }
    await route.fulfill({ response, json: rewards });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInAs("user");
  await page.goto("/rewards");

  await expect(
    page.getByText(
      "Level up your badges and choose which ones appear on the leaderboard",
      { exact: true },
    ),
  ).toBeVisible();
  // Each title is the track's emoji and then its heading.
  const cards = page.locator('[data-slot="card"]');
  await expect(cards.locator('[data-slot="card-title"]')).toHaveText(
    TRACKS.map(([heading]) => new RegExp(`${heading}$`)),
  );
  for (const [heading, tiers] of TRACKS) {
    const rows = trackCard(page, heading).getByRole("listitem");
    await expect(rows).toHaveCount(5);
    for (const [index, [name, art]] of tiers.entries()) {
      const row = rows.nth(index);
      await expect(row.getByText(name, { exact: true })).toBeVisible();
      await expect(row.locator("svg[data-badge-art]")).toHaveAttribute(
        "data-badge-art",
        art,
      );
    }
  }
  const steel = trackCard(page, "Steel Baron");
  const oracle = trackCard(page, "Oracle");
  await expect(steel.locator('[data-slot="card-description"]')).toHaveText(
    "Grow your Tartan Coin balance and climb the ranks of the steel empire",
  );
  await expect(steel).toContainText("All tiers completed!");
  await expect(steel.getByText("Reach 5,000 coin balance")).toBeVisible();
  await expect(oracle).toContainText("2 / 3 to Lucky Guess");
  await expect(page.getByText("Closest next badge")).toBeVisible();
  await expect(page.getByText("1 correct predictions to go")).toBeVisible();
  const next = oracle.getByRole("listitem").first();
  const locked = oracle.getByRole("listitem").last();
  await expect(next.getByText("Next tier")).toHaveCSS("position", "absolute");
  await expect(next).not.toContainText("to go");
  await expect(locked.getByText("Locked")).toHaveCSS("position", "absolute");
  await expect(oracle.getByRole("button")).toHaveCount(0);
  const carnegie = steel.getByRole("button", { name: "Andrew Carnegie" });
  const equipIcon = carnegie.locator("svg.lucide-circle-plus");
  await expect(carnegie).toHaveAccessibleDescription(/^Earned/);
  await expect(carnegie).not.toContainText("Equip");
  await expect(tooltip(page)).toHaveCount(0);
  await equipIcon.hover();
  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page)).toHaveText("Equip");
  await expectTooltipUnderIcon(tooltip(page), equipIcon);

  for (const [width, columns] of [
    [1280, 3],
    [820, 2],
    [375, 1],
  ]) {
    await test.step(`${columns} columns at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await expect(equipIcon).toBeVisible();
      const bounds = await cards.evaluateAll((elements) =>
        elements.map((card) => {
          const { x, y, width } = card.getBoundingClientRect();
          return { x, y, width };
        }),
      );
      for (const [index, card] of bounds.entries()) {
        const column = index % columns;
        expect(card.x).toBeCloseTo(bounds[column].x, 0);
        expect(card.y).toBeCloseTo(bounds[index - column].y, 0);
        expect(card.width).toBeCloseTo(bounds[0].width, 0);
        if (column > 0) {
          const previous = bounds[index - 1];
          expect(card.x).toBeGreaterThan(previous.x + previous.width);
        } else if (index > 0) {
          expect(card.y).toBeGreaterThan(bounds[index - columns].y);
        }
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      const rowsFit = await cards
        .locator("li > :first-child")
        .evaluateAll((rows) =>
          rows.every((row) => {
            const children = Array.from(row.children);
            return (
              row.scrollWidth <= row.clientWidth &&
              children.every((child, index) => {
                const bounds = child.getBoundingClientRect();
                return (
                  child.scrollWidth <= child.clientWidth &&
                  (index === 0 ||
                    children[index - 1].getBoundingClientRect().right <=
                      bounds.left) &&
                  bounds.right <= row.getBoundingClientRect().right
                );
              })
            );
          }),
        );
      expect(rowsFit).toBe(true);
    });
  }
});

test("an equipped Booth Builder stays on the leaderboard after earning Trend Setter", async ({
  page,
  signInAs,
  seedMarket,
  seedBet,
  apiAs,
}) => {
  test.slow(); // Two award checks, settlement, and navigation between both pages.
  // Five approved markets earn Architect tier 3.
  for (let i = 0; i < 5; i++) await seedMarket({ creatorRole: "user" });
  await signInAs("user");
  await page.goto("/rewards");

  const architect = trackCard(page, "Architect");
  const booth = architect.getByRole("button", { name: "Booth Builder" });
  const trendSetter = architect.getByRole("button", { name: "Trend Setter" });
  const locked = architect.getByRole("listitem").last();
  await expect(booth).toContainText("Booth Builder");
  await expect(booth).toBeEnabled();
  await expect(locked).toContainText("Market Maven");
  await expect(locked.getByRole("button")).toHaveCount(0);
  // Earned art sits on the tier color; locked art on the muted surface.
  await expect(
    booth.locator("svg[data-badge-art] > :first-child"),
  ).toHaveAttribute("fill", /^#/);
  await expect(
    locked.locator("svg[data-badge-art] path").first(),
  ).toHaveAttribute("fill", "var(--color-muted)");

  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/api/auth/profile", async (route) => {
    if (route.request().method() === "PATCH") await saveGate;
    await route.continue();
  });
  try {
    await booth.press("Enter");
    await expect(booth.getByText("Saving...")).toBeVisible();
    await expect(booth).toBeDisabled();
    await expect(booth).toBeFocused();
    await expect(booth).toHaveAttribute("aria-pressed", "true");
  } finally {
    releaseSave();
  }
  const equippedIcon = booth.locator("svg.lucide-circle-check");
  await expect(equippedIcon).toBeVisible();
  await expect(booth).not.toContainText("Equipped");
  await expect(booth).toHaveAttribute("aria-pressed", "true");
  const savedProfile = await apiAs("user", "GET", "/api/auth/me");
  expect(savedProfile.status).toBe(200);
  expect(savedProfile.body.equipped_badges).toEqual(
    expect.objectContaining({ architect: expect.any(String) }),
  );
  const fencePainter = architect.getByRole("button", { name: "Fence Painter" });
  let releaseFailure!: () => void;
  const failureGate = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  await page.route(
    "**/api/auth/profile",
    async (route) => {
      await failureGate;
      await route.fulfill({ status: 503, json: {} });
    },
    { times: 1 },
  );
  try {
    await fencePainter.press("Enter");
    await expect(fencePainter).toBeDisabled();
    await expect(fencePainter).toHaveAttribute("aria-pressed", "true");
    await expect(booth).toHaveAttribute("aria-pressed", "false");
  } finally {
    releaseFailure();
  }
  await expect(fencePainter).toBeEnabled();
  await expect(fencePainter).toHaveAttribute("aria-pressed", "false");
  await expect(booth).toHaveAttribute("aria-pressed", "true");
  const afterFailure = await apiAs("user", "GET", "/api/auth/me");
  expect(afterFailure.status).toBe(200);
  expect(afterFailure.body.equipped_badges).toEqual(
    savedProfile.body.equipped_badges,
  );

  await equippedIcon.hover();
  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page)).toHaveText("Equipped");
  await expectTooltipUnderIcon(tooltip(page), equippedIcon);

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

  // Rank the fixture user on the real board. Put only this test's market in
  // the admin queue and settle through the normal adjudication endpoint.
  const market = await seedMarket({ creatorRole: "admin" });
  await seedBet(market, { role: "user", side: "YES" });
  await serviceClient()
    .from("markets")
    .update({ status: "admin_review" })
    .eq("id", market.id)
    .throwOnError();
  const settlement = await apiAs(
    "super_admin",
    "POST",
    `/api/admin/markets/${market.id}/resolve`,
    { outcome: "YES" },
  );
  expect(settlement.status).toBe(200);
  const board = await apiAs(
    "anon",
    "GET",
    "/api/leaderboard/points?period=all_time",
  );
  expect(board.status).toBe(200);
  const entry = (
    board.body as {
      id: string;
      equipped_badges: Record<string, string>;
      display_badges: string[];
    }[]
  ).find((row) => row.id === ROLE_IDS.user);
  expect(entry?.equipped_badges.architect).toBeTruthy();
  expect(entry?.display_badges).toEqual([entry?.equipped_badges.architect]);
  await page.goto("/leaderboard/all");
  const podium = page.getByRole("region", { name: "All-time top callers" });
  const badge = podium.getByRole("img", { name: "Booth Builder", exact: true });
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute("title", "Booth Builder");
  const art = badge.locator("svg");
  await expect(art).toHaveAttribute("data-badge-art", "carnival-booth");
  await expect(art).toHaveAttribute("width", "20");
  await expect(podium.getByRole("img", { name: "Trend Setter" })).toHaveCount(
    0,
  );

  await page.goto("/rewards");
  await expect(booth).toHaveAttribute("aria-pressed", "true");
  await booth.press("Space");
  await expect(booth.locator("svg.lucide-circle-plus")).toBeVisible();
  await expect(booth).toHaveAttribute("aria-pressed", "false");
  await expect(trendSetter).toContainText("Showing on leaderboard");
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Leaderboard", exact: true })
    .click();
  await page.getByRole("button", { name: "All time" }).click();
  await expect(
    podium.getByRole("img", { name: "Trend Setter" }).locator("svg"),
  ).toHaveAttribute("data-badge-art", "trend-up");
  await expect(badge).toHaveCount(0);
});

test("earned badges appear on regular and pinned rows and both leaderboard side panels", async ({
  page,
  signInAs,
  apiAs,
}) => {
  // Keep the real catalog and use fixed ranks to exercise every row layout.
  const catalog = await apiAs("anon", "GET", "/api/rewards/badges");
  expect(catalog.status).toBe(200);
  const tiers = catalog.body as { id: string; name: string }[];
  const koi = tiers.find((tier) => tier.name === "Koi");
  if (!koi) throw new Error("Missing Koi in the tier catalog");
  // The first page shows 15, so the user at 17 is pinned beneath it.
  const points = Array.from({ length: 17 }, (_, index) => ({
    rank: index + 1,
    id: index === 16 ? ROLE_IDS.user : `rank-${index + 1}`,
    display_name: `Player ${index + 1}`,
    username: `player${index + 1}`,
    points: 100 - index,
    avatar_url: null,
    equipped_badges: {},
    display_badges: [3, 16].includes(index) ? [koi.id] : [],
  }));
  await page.route("**/api/leaderboard/points?*", (route) =>
    route.fulfill({ json: points }),
  );
  await page.route("**/api/leaderboard/climbers?*", (route) =>
    route.fulfill({
      json: [
        { ...points[3], starting_rank: 5, current_rank: 4, places_gained: 1 },
      ],
    }),
  );
  await page.route("**/api/leaderboard/win-streaks?*", (route) =>
    route.fulfill({
      json: [{ ...points[3], current_streak: 2, longest_streak: 2 }],
    }),
  );
  await signInAs("user");
  await page.goto("/leaderboard");
  await page.getByRole("button", { name: "All time" }).click();
  const ranking = page.getByRole("region", { name: "Points ranking" });
  const row = (section: Locator, name: string) =>
    section
      .getByRole("listitem")
      .filter({ has: page.getByText(name, { exact: true }) });
  for (const item of [
    row(ranking, "Player 4"),
    row(page.getByRole("list", { name: "Your rank" }), "Player 17"),
    row(page.getByRole("region", { name: "Top climbers" }), "Player 4"),
    row(page.getByRole("region", { name: "Hot streaks" }), "Player 4"),
  ]) {
    const badge = item.getByRole("img", { name: "Koi", exact: true });
    await expect(badge).toBeVisible();
    await expect(badge.locator("svg")).toHaveAttribute("data-badge-art", "koi");
  }
  const newcomer = row(ranking, "Player 5");
  await expect(newcomer).toBeVisible();
  await expect(newcomer.locator("[data-badge-art]")).toHaveCount(0);
});
