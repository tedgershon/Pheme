import { test as base } from "@playwright/test";
import { finishBrowserWriter } from "./stack-lock";

// The config acquires the worker's writer connection before test code loads.
// An automatic worker fixture tears down after test fixtures and afterAll.
export const test = base.extend<
  Record<never, never>,
  { stackWriter: undefined }
>({
  stackWriter: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      await use(undefined);
      await finishBrowserWriter();
    },
    { scope: "worker", auto: true },
  ],
});
