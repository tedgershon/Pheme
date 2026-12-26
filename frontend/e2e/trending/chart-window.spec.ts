import type { Browser, Page, TestInfo } from "@playwright/test";
import { expect, test } from "../fixtures";

// E2E_CHART_TRACE=<CPU slowdown> records a trace of each switch and prints its
// timings. Nothing asserts on them, so runner speed cannot fail the test.

const HISTORY_SIZE = 600;
const CPU_THROTTLE = Number(process.env.E2E_CHART_TRACE ?? 0);
const DAY = 24 * 60 * 60 * 1000;

// Frame capture would add to the timings.
if (CPU_THROTTLE) test.use({ video: "off" });

function history(marketId: string, noEvery: number) {
  return Array.from({ length: HISTORY_SIZE }, (_, position) => ({
    id: `${marketId}-${position}`,
    user_id: "synthetic-bettor",
    market_id: marketId,
    side: position % noEvery === 0 ? "NO" : "YES",
    amount: 1 + ((position * 7) % 23),
    created_at: new Date(Date.now() - (position + 1) * 60_000).toISOString(),
  }));
}

test("switching carousel markets charts each one's latest 50 bets", async ({
  browser,
  page,
  seedMarket,
}, testInfo) => {
  // Older than the trending week, so the carousel orders them by pool.
  const seed = (title: string, age: number, pool: number) =>
    seedMarket({
      title,
      created_at: new Date(Date.now() - age * DAY).toISOString(),
      yes_pool_total: pool,
    });
  const first = await seed("Busy market one", 20, 500);
  const second = await seed("Busy market two", 21, 400);
  const feeds = new Map([
    [first.id, history(first.id, 2)],
    [second.id, history(second.id, 5)],
  ]);
  const reads: string[] = [];
  await page.route("**/api/markets/*/bets*", async (route) => {
    const url = new URL(route.request().url());
    const marketId = url.pathname.split("/")[3];
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    reads.push(`${marketId}${url.search}`);
    // Long enough to tell waiting for data apart from main-thread work.
    if (CPU_THROTTLE) await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: feeds.get(marketId)?.slice(offset, offset + limit) ?? [],
    });
  });

  await page.goto("/markets");
  const carousel = page.getByRole("region", { name: "Trending Markets" });
  const curve = carousel.locator(".recharts-area-curve");
  const points = async () =>
    (await curve.getAttribute("d"))?.split(/[ML]/).filter(Boolean).length;
  const shows = async (title: string) => {
    await expect(carousel.getByRole("heading", { name: title })).toBeVisible();
    await expect.poll(points).toBe(50);
  };

  await shows(first.title);
  const firstCurve = (await curve.getAttribute("d")) as string;
  expect(reads).toEqual([`${first.id}?limit=50`]);

  await traced(browser, page, testInfo, "uncached-market", async () => {
    await carousel
      .getByRole("button", { name: "Next trending market" })
      .click();
    await shows(second.title);
  });
  await expect(curve).not.toHaveAttribute("d", firstCurve);
  expect(reads).toEqual([`${first.id}?limit=50`, `${second.id}?limit=50`]);

  await traced(browser, page, testInfo, "cached-market", async () => {
    await carousel
      .getByRole("button", { name: "Previous trending market" })
      .click();
    await shows(first.title);
  });
  await expect(curve).toHaveAttribute("d", firstCurve);
  // A stale entry may refresh in the background, still as the first page.
  expect(new Set(reads)).toEqual(
    new Set([`${first.id}?limit=50`, `${second.id}?limit=50`]),
  );
});

interface TraceEvent {
  name: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  args?: { data?: { type?: string; url?: string; requestId?: string } };
}

async function traced(
  browser: Browser,
  page: Page,
  testInfo: TestInfo,
  name: string,
  interact: () => Promise<void>,
) {
  if (!CPU_THROTTLE) return interact();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  await page.evaluate(() => {
    const region = document.querySelector(
      '[aria-labelledby="trending-heading"]',
    );
    const curve = () =>
      region?.querySelector(".recharts-area-curve")?.getAttribute("d");
    let last = curve();
    new MutationObserver(() => {
      const d = curve();
      if (d && d !== last) performance.mark("chart-updated");
      last = d;
    }).observe(region as Element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["d"],
    });
  });
  await browser.startTracing(page, {
    path: testInfo.outputPath(`${name}.json`),
    categories: [
      "devtools.timeline",
      "disabled-by-default-devtools.timeline",
      "blink.user_timing",
    ],
  });
  await interact();
  // The chart animates for 1.5 s after its data arrives.
  await page.waitForTimeout(2_000);
  const trace = JSON.parse((await browser.stopTracing()).toString());
  await cdp.detach();
  console.log(
    `${name}, ${HISTORY_SIZE} bets, ${CPU_THROTTLE}x CPU: ${summary(trace.traceEvents)}`,
  );
}

function summary(events: TraceEvent[]) {
  const click = events.find(
    (e) => e.name === "EventDispatch" && e.args?.data?.type === "click",
  ) as TraceEvent;
  const main = events
    .filter((e) => e.pid === click.pid && e.tid === click.tid)
    .sort((a, b) => a.ts - b.ts);
  const after = (ts: number) => `${((ts - click.ts) / 1000).toFixed(0)} ms`;
  const paint = main.find((e) => e.name === "Paint" && e.ts > click.ts);
  const updates = main.filter(
    (e) => e.name === "chart-updated" && e.ts > click.ts,
  );
  const request = main.find(
    (e) =>
      e.name === "ResourceSendRequest" && e.args?.data?.url?.includes("/bets"),
  );
  const response = main.find(
    (e) =>
      e.name === "ResourceFinish" &&
      e.args?.data?.requestId === request?.args?.data?.requestId,
  );
  const tasks = main.filter(
    (e) => e.name === "RunTask" && e.ts + (e.dur ?? 0) > click.ts,
  );
  const long = tasks
    .filter((e) => (e.dur ?? 0) > 50_000)
    .map((e) => `${((e.dur ?? 0) / 1000).toFixed(0)} ms at ${after(e.ts)}`);
  return [
    `next paint ${paint ? after(paint.ts + (paint.dur ?? 0)) : "not found"}`,
    request && response
      ? `data wait ${((response.ts - request.ts) / 1000).toFixed(0)} ms`
      : "no request",
    updates.length
      ? `chart updated ${after(updates[0].ts)} to ${after(updates[updates.length - 1].ts)}`
      : "no chart update",
    `longest of ${tasks.length} tasks ${(Math.max(...tasks.map((e) => e.dur ?? 0)) / 1000).toFixed(0)} ms`,
    `tasks over 50 ms: ${long.join(", ") || "none"}`,
  ].join("; ");
}
