import { expect, it } from "vitest";
import { productionOnly } from "../../e2e/support/production";

const PRODUCTION = '<html><script src="/_next/static/chunks/main.js"></script>';
const TURBOPACK_DEV = '<script src="/_next/static/chunks/hmr-client.js">';
const WEBPACK_DEV = '<script>new EventSource("/_next/webpack-hmr")</script>';

it.each([
  // A production page runs the check whatever the run promised.
  [PRODUCTION, {}, "run"],
  [PRODUCTION, { E2E_REQUIRE_PRODUCTION: "1" }, "run"],
  // A dev server skips it in an ordinary run, including one against servers
  // started elsewhere (PLAYWRIGHT_BASE_URL leaves the variable unset).
  [TURBOPACK_DEV, {}, "skip"],
  [WEBPACK_DEV, { PLAYWRIGHT_BASE_URL: "http://localhost:3000" }, "skip"],
  [TURBOPACK_DEV, { E2E_REQUIRE_PRODUCTION: "0" }, "skip"],
  // A run that promised production fails on a dev server instead.
  [TURBOPACK_DEV, { E2E_REQUIRE_PRODUCTION: "1" }, "fail"],
  [WEBPACK_DEV, { E2E_REQUIRE_PRODUCTION: "1" }, "fail"],
] as const)("%s with %o: %s", (html, env, outcome) => {
  expect(productionOnly(html, env)).toBe(outcome);
});
