import type { Page, Request } from "@playwright/test";

const CLAIM_PATH = "/api/auth/claim-daily";
const ME_PATH = "/api/auth/me";

export function popup(page: Page) {
  return page.getByRole("dialog");
}

/** Today's automatic-prompt marker; null until the popup has opened by itself. */
export function claimMarker(page: Page) {
  return page.evaluate(() => localStorage.getItem("pheme:claim-popup"));
}

/** Counts every claim the browser sends from now on. */
export function countClaimRequests(page: Page) {
  const sent: Request[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === CLAIM_PATH
    ) {
      sent.push(request);
    }
  });
  return {
    get count() {
      return sent.length;
    },
  };
}

function isAccountFetch(request: Request) {
  return (
    request.method() === "GET" && new URL(request.url()).pathname === ME_PATH
  );
}

/** Waits for the browser's next GET /api/auth/me to finish. */
export function accountRefetched(page: Page) {
  return page.waitForResponse((response) => isAccountFetch(response.request()));
}

/**
 * Holds every browser GET /api/auth/me open until `release()`. `requested`
 * settles when the first one arrives.
 */
export async function holdAccountFetches(page: Page) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrived: () => void = () => {};
  const requested = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  await page.route(`**${ME_PATH}`, async (route) => {
    if (!isAccountFetch(route.request())) return route.fallback();
    arrived();
    await gate;
    await route.fallback();
  });
  return { requested, release };
}

/**
 * Makes the open page refetch the account, as returning to the tab does once
 * the cached copy is stale. Needs the page clock fixed at `start` beforehand.
 */
export async function refetchAccount(page: Page, start: number) {
  await page.clock.setFixedTime(start + 2 * 60_000);
  const refetched = accountRefetched(page);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
  await refetched;
}
