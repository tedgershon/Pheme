const BUILD_MODE = "PHEME_E2E_BUILD_MODE";
const REQUIRE_PRODUCTION = "E2E_REQUIRE_PRODUCTION";

type BuildMode = "production" | "development";

export async function checkProductionFrontend(baseURL: string) {
  const response = await fetch(new URL("/api/build-mode", baseURL), {
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  const body = response.ok ? await response.json().catch(() => null) : null;
  const mode = body?.mode;
  if (mode !== "production" && mode !== "development") {
    throw new Error(
      `Could not confirm the frontend build mode at ${baseURL} (HTTP ${response.status}). Use a frontend built from this checkout.`,
    );
  }
  if (process.env[REQUIRE_PRODUCTION] === "1" && mode !== "production") {
    throw new Error(
      `${REQUIRE_PRODUCTION}=1 requires a production build. Start an external production build or use the managed production run.`,
    );
  }
  process.env[BUILD_MODE] = mode;
}

export function frontendBuildMode(): BuildMode {
  const mode = process.env[BUILD_MODE];
  if (mode !== "production" && mode !== "development") {
    throw new Error(
      "Playwright setup did not confirm the frontend build mode.",
    );
  }
  return mode;
}
