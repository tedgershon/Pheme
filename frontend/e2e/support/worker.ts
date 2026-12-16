import { test as base } from "@playwright/test";
import { trackApiRequests, trackBrowserWrites } from "./browser-writes";
import { finishBrowserWriter } from "./stack-lock";

// The config acquires the worker's writer connection before test code loads.
// An automatic worker fixture tears down after test fixtures and afterAll.
// Every browser context the fixtures create sends its writes through the
// worker, which waits for them before confirming completion.
export const test = base.extend<
  Record<never, never>,
  { stackWriter: undefined }
>({
  browser: [
    async ({ browser }, use) => {
      // browser.newPage() also delegates to newContext(). Install the guard
      // before a test can navigate a manually created context.
      const create = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await create(options);
        await trackBrowserWrites(
          context,
          options?.baseURL ?? process.env.E2E_BASE_URL,
        );
        return context;
      };
      await use(browser);
    },
    { scope: "worker" },
  ],
  context: async ({ context, baseURL }, use) => {
    // Reused contexts can bypass newContext().
    await trackBrowserWrites(context, baseURL);
    await use(context);
  },
  request: async ({ request, baseURL }, use) => {
    trackApiRequests(request, baseURL);
    await use(request);
  },
  stackWriter: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      await use(undefined);
      await finishBrowserWriter();
    },
    { scope: "worker", auto: true },
  ],
});
