// Shareable Leaderboard filter paths (#133):
// /leaderboard[/month|/all][/<category>]. This week and All topics have no
// segment. Each case picks one topic across all three periods, walks Back and
// Forward, clears the topic, then opens every period's link directly.

import type { Page, Request } from "@playwright/test";
import {
  expect,
  type SeedBetOptions,
  type SeededMarket,
  type SeedMarketOptions,
  test,
} from "../fixtures";
import {
  expectPath,
  joinPath,
  navLink,
  otherCategory,
  TOPIC_OPTIONS,
  type TopicOption,
} from "../support/filter-paths";
import { ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

interface PeriodOption {
  label: string;
  segment: string | null;
  podium: string;
  empty: string;
  climbers: string;
}

const PERIODS: readonly PeriodOption[] = [
  {
    label: "This week",
    segment: null,
    podium: "This week’s top callers",
    empty: "No calls have resolved this week",
    climbers: "Places gained on the points board since Monday.",
  },
  {
    label: "This month",
    segment: "month",
    podium: "This month’s top callers",
    empty: "No calls have resolved this month",
    climbers: "Places gained on the points board since the 1st.",
  },
  {
    label: "All time",
    segment: "all",
    podium: "All-time top callers",
    empty: "No calls have resolved yet",
    climbers:
      "Climbers track today, this week or this month. Showing this week.",
  },
];
const [WEEK, MONTH, ALL_TIME] = PERIODS;
const ALL_TOPICS = TOPIC_OPTIONS[0];

const leaderboardPath = (period: PeriodOption, topic: TopicOption) =>
  joinPath("/leaderboard", period.segment, topic.slug);

const topicName = (topic: TopicOption) =>
  topic.slug ? topic.label : "All topics";

async function pickTopic(page: Page, topic: TopicOption) {
  await page.getByRole("button", { name: /^Category:/ }).click();
  await page
    .getByRole("menuitemradio", { name: topicName(topic), exact: true })
    .click();
}

/**
 * Resolves a market in `topic` (uncategorized for All) with one bet from the
 * user fixture, so the user ranks on every period's board for that topic.
 * Returns the user's display name.
 */
async function rankUser(
  topic: TopicOption,
  seedMarket: (opts?: SeedMarketOptions) => Promise<SeededMarket>,
  seedBet: (market: SeededMarket, opts: SeedBetOptions) => Promise<string>,
) {
  const market = await seedMarket({
    categories: [topic.slug ? topic.label : "All"],
  });
  await seedBet(market, { role: "user", side: "YES" });
  const db = serviceClient();
  for (const fields of [
    { status: "closed", close_at: new Date(Date.now() - 60_000).toISOString() },
    {
      status: "resolved",
      resolved_outcome: "YES",
      resolved_at: new Date().toISOString(),
    },
  ]) {
    const { error } = await db
      .from("markets")
      .update(fields)
      .eq("id", market.id);
    if (error) throw new Error(`Resolving the market failed: ${error.message}`);
  }
  const { data, error } = await db
    .from("profiles")
    .select("display_name")
    .eq("id", ROLE_IDS.user)
    .single();
  if (error) throw new Error(`Profile lookup failed: ${error.message}`);
  return data.display_name as string;
}

/**
 * The path, both controls and the board match the filters. `ranked` is the
 * name on the podium, or null when the board is empty.
 */
async function expectBoard(
  page: Page,
  period: PeriodOption,
  topic: TopicOption,
  ranked: string | null,
) {
  await expectPath(page, leaderboardPath(period, topic));
  const periods = page.getByRole("group", { name: "Period" });
  for (const option of PERIODS) {
    await expect(
      periods.getByRole("button", { name: option.label, exact: true }),
    ).toHaveAttribute("aria-pressed", String(option === period));
  }
  await expect(
    page.getByRole("button", {
      name: `Category: ${topicName(topic)}`,
      exact: true,
    }),
  ).toBeVisible();
  if (ranked) {
    await expect(
      page.getByRole("region", { name: period.podium }).getByText(ranked),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", { name: period.empty }),
    ).toBeVisible();
    await expect(
      page.getByText(
        `Points come from markets that resolve${topic.slug ? ` in ${topic.label}` : ""}. Check back as markets close.`,
      ),
    ).toBeVisible();
  }
  await expect(
    page
      .getByRole("region", { name: "Top climbers" })
      .getByText(period.climbers),
  ).toBeVisible();
  await expect(navLink(page, "Leaderboard")).toHaveAttribute(
    "aria-current",
    "page",
  );
}

/** Records the rails' API requests as "period category" strings. */
function recordRails(page: Page) {
  const climbers = new Set<string>();
  const streaks: (string | null)[] = [];
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/api/leaderboard/climbers")) {
      climbers.add(
        `${url.searchParams.get("period")} ${url.searchParams.get("category") ?? "All"}`,
      );
    }
    if (url.pathname.endsWith("/api/leaderboard/win-streaks")) {
      streaks.push(url.searchParams.get("category"));
    }
  });
  return { climbers, streaks };
}

for (const topic of TOPIC_OPTIONS) {
  test(`${topic.label} keeps its path across every period`, async ({
    page,
    context,
    seedMarket,
    seedBet,
  }) => {
    const ranked = await rankUser(topic, seedMarket, seedBet);
    const rails = recordRails(page);

    await page.goto("/leaderboard");
    await expectBoard(page, WEEK, ALL_TOPICS, ranked);
    if (topic !== ALL_TOPICS) {
      await pickTopic(page, topic);
      await expectBoard(page, WEEK, topic, ranked);
    }

    // Changing the period keeps the topic, one history entry per change.
    for (const period of [MONTH, ALL_TIME, WEEK]) {
      await page
        .getByRole("group", { name: "Period" })
        .getByRole("button", { name: period.label, exact: true })
        .click();
      await expectBoard(page, period, topic, ranked);
    }
    await page.goBack();
    await expectBoard(page, ALL_TIME, topic, ranked);
    await page.goBack();
    await expectBoard(page, MONTH, topic, ranked);
    await page.goForward();
    await expectBoard(page, ALL_TIME, topic, ranked);

    // Clearing the topic keeps the period.
    if (topic !== ALL_TOPICS) {
      await pickTopic(page, ALL_TOPICS);
      await expectBoard(page, ALL_TIME, ALL_TOPICS, ranked);
      await page.goBack();
      await expectBoard(page, ALL_TIME, topic, ranked);
    }

    // Top Climbers follows the topic, with This week standing in for All
    // time; Hot Streaks is never filtered.
    const category = topic.slug ? topic.label : "All";
    const climbers = [...rails.climbers].filter((c) =>
      c.endsWith(` ${category}`),
    );
    expect(climbers.sort()).toEqual([
      `monthly ${category}`,
      `weekly ${category}`,
    ]);
    expect([...rails.climbers].some((c) => c.startsWith("all_time"))).toBe(
      false,
    );
    expect(rails.streaks.every((category) => category === null)).toBe(true);

    // Every period's link restores the view in a new tab and on reload.
    const tab = await context.newPage();
    for (const period of PERIODS) {
      await tab.goto(leaderboardPath(period, topic));
      await expectBoard(tab, period, topic, ranked);
      await tab.reload();
      await expectBoard(tab, period, topic, ranked);
    }

    // The explicit week segment is dropped on the server.
    const explicit = await tab.goto(joinPath("/leaderboard/week", topic.slug));
    expect(explicit?.request().redirectedFrom()).toBeTruthy();
    await expectBoard(tab, WEEK, topic, ranked);

    // Another topic's board does not include this one's results.
    if (topic !== ALL_TOPICS) {
      await tab.goto(leaderboardPath(MONTH, otherCategory(topic)));
      await expectBoard(tab, MONTH, otherCategory(topic), null);
    }
    await tab.close();
  });
}

test("an empty board names its period and topic", async ({ page }) => {
  const topic = TOPIC_OPTIONS[3];
  for (const period of PERIODS) {
    await page.goto(leaderboardPath(period, topic));
    await expectBoard(page, period, topic, null);
  }
});

test("explicit weekly defaults redirect on the server", async ({ request }) => {
  for (const [from, to] of [
    ["/leaderboard/week", "/leaderboard"],
    ["/leaderboard/week/sports", "/leaderboard/sports"],
  ]) {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status(), from).toBe(307);
    expect(new URL(response.headers().location, response.url()).pathname).toBe(
      to,
    );
  }
});

test("unknown leaderboard paths are not found", async ({ request }) => {
  for (const path of [
    "/leaderboard/unknown",
    "/leaderboard/sports/month",
    "/leaderboard/month/all",
  ]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});
