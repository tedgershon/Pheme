import { afterEach, expect, it, vi } from "vitest";
import {
  checkProductionFrontend,
  frontendBuildMode,
} from "../../e2e/support/production";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ["production", "0", true],
  ["production", "1", true],
  ["development", "0", true],
  ["development", "1", false],
  ["test", "1", false],
  [null, "1", false],
  [null, "0", false],
] as const)(
  "checks frontend mode %s (production required: %s)",
  async (mode, required, accepted) => {
    vi.stubEnv("E2E_REQUIRE_PRODUCTION", required);
    vi.stubEnv("PHEME_E2E_BUILD_MODE", undefined);
    const fetchMode = vi.fn(async () =>
      mode === null
        ? new Response("<html>webpack-hmr</html>")
        : Response.json({ mode }),
    );
    vi.stubGlobal("fetch", fetchMode);
    const check = checkProductionFrontend("http://localhost:3100");
    if (accepted) {
      await check;
      expect(frontendBuildMode()).toBe(mode);
    } else {
      await expect(check).rejects.toThrow(
        /production build|confirm the frontend build mode/,
      );
      expect(frontendBuildMode).toThrow();
    }
    expect(fetchMode).toHaveBeenCalledTimes(1);
    expect(fetchMode.mock.calls[0]).toEqual([
      new URL("http://localhost:3100/api/build-mode"),
      expect.objectContaining({ redirect: "error" }),
    ]);
  },
);
