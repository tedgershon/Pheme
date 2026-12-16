import { test as base } from "@playwright/test";
import { trackBrowserWrites } from "./browser-writes";
import { finishBrowserWriter } from "./stack-lock";

// The config acquires the worker's writer connection before test code loads.
// An automatic worker fixture tears down after test fixtures and afterAll.
// Every browser context the fixtures create sends its writes through the
// worker, which waits for them before confirming completion.
export const test = base.extend<
  Record<never, never>,
  { stackWriter: undefined }
>({
  context: async ({ context }, use) => {
    await trackBrowserWrites(context);
    await use(context);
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
