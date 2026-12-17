// Checks that only mean something on a production build. `next dev` copies
// request cookies, which include the session, into the page's inline debug
// data, so a session-token check on a dev server proves nothing.

/** Markup only a Next.js dev server renders: its hot-reload client. */
export const DEV_SERVER_MARKUP = /hmr-client|webpack-hmr/;

/**
 * Set to "1" when the run promises production coverage. `pnpm e2e:prod` sets
 * it (playwright.config.mts) and CI sets it for its production build.
 */
export const REQUIRE_PRODUCTION = "E2E_REQUIRE_PRODUCTION";

/**
 * What a production-only check does with a page: run it, skip it on a dev
 * server, or fail when the run promised a production build and got a dev
 * server instead.
 */
export function productionOnly(
  html: string,
  env: Record<string, string | undefined> = process.env,
): "run" | "skip" | "fail" {
  if (!DEV_SERVER_MARKUP.test(html)) return "run";
  return env[REQUIRE_PRODUCTION] === "1" ? "fail" : "skip";
}
