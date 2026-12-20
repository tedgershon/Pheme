// The Resolutions page and Home read each market's stage from its status and
// proposed outcome, not from whichever timestamp is filled (#233). SQL fills
// resolution_window_end when a market closes, so a proposal carries an old
// community window beside its later dispute deadline. Each test builds a market
// through the API and checks the card, its deadline, its action and the
// requests the page makes.

import type { Page } from "@playwright/test";
import { expect, type StatedMarket, test } from "../controls/market-states";
import { serviceClient } from "../support/supabase";

async function expireLegacyWindow(market: StatedMarket) {
  const { error } = await serviceClient()
    .from("markets")
    .update({
      resolution_window_end: new Date(Date.now() - 3_600_000).toISOString(),
    })
    .eq("id", market.id);
  if (error) throw new Error(`Window update failed: ${error.message}`);
}

/** Records every vote, vote-list and tally request the page makes for this market. */
function watchVoteFeeds(page: Page, market: StatedMarket) {
  const seen: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.includes(market.id) &&
      /\/(community-vote|dispute\/vote)(s(\/tally)?)?$/.test(url.pathname)
    ) {
      seen.push(`${request.method()} ${url.pathname}`);
    }
  });
  return seen;
}

function cardFor(page: Page, market: StatedMarket) {
  return page
    .locator("section[data-stage]")
    .filter({ has: page.getByRole("link", { name: market.title }) });
}

test("a proposal card counts to the dispute deadline and asks for no community vote", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("proposed", { creator: "admin" });
  await expireLegacyWindow(market);
  await signInAs("user");
  const feeds = watchVoteFeeds(page, market);

  await page.goto("/resolutions");
  const card = cardFor(page, market);
  await expect(card).toHaveAttribute("data-stage", "proposal");
  await expect(card.getByText(/Concerns close in 2[0-3]h/)).toBeVisible();
  await expect(card.getByText("Expired")).toHaveCount(0);
  await expect(card.getByRole("button", { name: /Vote (Yes|No)/ })).toHaveCount(
    0,
  );
  await expect(card.getByText("Voter reward")).toHaveCount(0);

  await card.getByRole("link", { name: "Review and file a concern" }).click();
  await expect(page).toHaveURL(new RegExp(`/markets/${market.slug}$`));
  await expect(page.getByText("Dispute Resolution")).toBeVisible();
  expect(feeds).toEqual([]);
});

test("Home shows the same proposal deadline", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("proposed", { creator: "admin" });
  await expireLegacyWindow(market);
  await signInAs("user");

  await page.goto("/");
  const row = page
    .getByTestId("home-pending-market-card")
    .filter({ hasText: market.title });
  await expect(row.getByText(/Disputes close · \d+h left/)).toBeVisible();
});

test("market detail closes the concern form at the deadline without a reload", async ({
  page,
  signInAs,
  marketIn,
  apiAs,
}) => {
  const market = await marketIn("proposed", {
    creator: "user",
    adminProposer: "admin",
  });
  const now = new Date();
  const { error } = await serviceClient()
    .from("markets")
    .update({
      dispute_deadline: new Date(now.getTime() + 600_000).toISOString(),
    })
    .eq("id", market.id);
  if (error)
    throw new Error(`Dispute deadline update failed: ${error.message}`);
  await signInAs("user");
  await page.clock.install({ time: now });
  await page.goto(`/markets/${market.slug}`);
  const submit = page.getByRole("button", { name: "Submit Dispute" });
  await expect(submit).toBeEnabled();
  await page
    .getByPlaceholder("Why are you disputing this outcome?")
    .fill("Evidence submitted before the concern window closes.");

  await page.clock.fastForward("10:00");

  await expect(
    page.getByText("The window for concerns has closed."),
  ).toBeVisible();
  await expect(submit).toHaveCount(0);
  const { body, status } = await apiAs(
    "user",
    "GET",
    `/api/markets/${market.id}`,
  );
  expect(status).toBe(200);
  expect(body).toMatchObject({ status: "pending_resolution" });
});

test("a community card counts to its window, records a vote and shows the reward", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("community", { creator: "admin" });
  await signInAs("user");
  const feeds = watchVoteFeeds(page, market);

  await page.goto("/resolutions");
  const card = cardFor(page, market);
  await expect(card).toHaveAttribute("data-stage", "community");
  await expect(card.getByText(/Community vote ends in 2[0-3]h/)).toBeVisible();
  await expect(card.getByText(/\(4% of pool\)/)).toBeVisible();
  await card.getByRole("button", { name: "Vote Yes" }).click();
  await expect(card.getByText(/You voted Yes/)).toBeVisible();
  expect(feeds).toContain(
    `GET /api/markets/${market.id}/community-votes/tally`,
  );
  expect(feeds).not.toContain(`GET /api/markets/${market.id}/community-votes`);
  expect(feeds).toContain(`POST /api/markets/${market.id}/community-vote`);
});

test("community detail hydrates its countdown with a skewed browser clock", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("community", { creator: "admin" });
  await signInAs("user");
  await page.clock.install({ time: new Date(Date.now() + 300_000) });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto(`/markets/${market.slug}`);
  await expect(page.getByText(/Community vote ends in/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Vote YES" })).toBeEnabled();
  expect(pageErrors).toEqual([]);
});

test("a disputed card counts to the voting deadline and lets an eligible voter vote", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("disputed", {
    creator: "admin",
    disputer: "user",
  });
  await expireLegacyWindow(market);
  await signInAs("user");
  const feeds = watchVoteFeeds(page, market);

  await page.goto("/resolutions");
  const card = cardFor(page, market);
  await expect(card).toHaveAttribute("data-stage", "disputed");
  await expect(card.getByText("Under Dispute")).toBeVisible();
  await expect(card.getByText(/Dispute vote ends in (4[0-7])h/)).toBeVisible();
  await expect(card.getByText("Voter reward")).toHaveCount(0);
  await expect(
    page.getByText(
      /Winning voters share 4% of the pool when a community vote settles a market/,
    ),
  ).toBeVisible();
  await card.getByRole("button", { name: "Vote No" }).click();
  await expect(card.getByText(/You voted No/)).toBeVisible();
  expect(feeds).toContain(`GET /api/markets/${market.id}/dispute/votes/tally`);
  expect(feeds).not.toContain(`GET /api/markets/${market.id}/dispute/votes`);
  expect(feeds).toContain(`POST /api/markets/${market.id}/dispute/vote`);
});

test("a dispute card refreshes counts that predate the caller's vote", async ({
  page,
  signInAs,
  marketIn,
  apiAs,
}) => {
  const market = await marketIn("disputed", { disputer: "super_admin" });
  const path = `/api/markets/${market.id}/dispute`;
  const before = await apiAs("user", "GET", `${path}/votes/tally`);
  expect(before.body).toEqual({ yes: 0, no: 0, vote: null });
  const vote = await apiAs("user", "POST", `${path}/vote`, { vote: "NO" });
  expect(vote.status).toBe(200);

  await signInAs("user");
  // Replay the earlier snapshot once. Eligibility and the retry read the live vote.
  await page.route(
    `**${path}/votes/tally`,
    (route) => route.fulfill({ json: before.body }),
    { times: 1 },
  );
  const feeds = watchVoteFeeds(page, market);
  await page.goto("/resolutions");
  const card = cardFor(page, market);
  await expect(card.getByText(/You voted No/)).toBeVisible();
  await expect(
    card.getByRole("img", { name: "0 Yes votes, 1 No votes" }),
  ).toBeVisible();
  expect(
    feeds.filter((feed) => feed === `GET ${path}/votes/tally`),
  ).toHaveLength(2);
});

test("a disputed card shows the tally and withholds voting from a refunded bettor", async ({
  page,
  signInAs,
  marketIn,
}) => {
  const market = await marketIn("disputed", {
    disputer: "super_admin",
    refunded: ["user"],
  });
  await signInAs("user");

  await page.goto("/resolutions");
  const card = cardFor(page, market);
  await expect(
    card.getByRole("img", { name: /Yes votes, .* No votes/ }),
  ).toBeVisible();
  await expect(
    card.getByText("You are not eligible to vote in this dispute."),
  ).toBeVisible();
  await expect(card.getByRole("button", { name: /Vote (Yes|No)/ })).toHaveCount(
    0,
  );
});
