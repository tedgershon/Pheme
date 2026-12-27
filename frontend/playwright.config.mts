import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Playwright loads these TypeScript helpers as CommonJS, and Node 20 cannot
// find their named exports from an ES module import, so require them instead.
const load = createRequire(import.meta.url);
const {
  rejectSharedOutput,
  seedLastFailed,
}: typeof import("./e2e/support/last-failed") = load(
  "./e2e/support/last-failed",
);
const {
  localStack,
  pythonPath,
  REPO_ROOT,
}: typeof import("./e2e/support/local-stack") = load(
  "./e2e/support/local-stack",
);
const {
  CONTACT_TEST_INBOX,
  CONTACT_TEST_SENDER,
  mailboxSmtpPort,
}: typeof import("./e2e/support/mailbox") = load("./e2e/support/mailbox");
const {
  browserStackPlugin,
  ownBrowserStack,
}: typeof import("./e2e/support/stack-lock") = load("./e2e/support/stack-lock");

// Separate ports from the usual dev servers (3000/8000), which may point at the
// hosted project. Override both URLs to test servers you started yourself.
const baseURL =
  process.env.PLAYWRIGHT_BASE_URL ||
  `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3100"}`;
const apiURL = process.env.E2E_API_URL ?? "http://localhost:8100";
process.env.E2E_API_URL = apiURL;
process.env.E2E_BASE_URL = baseURL;

const stack = localStack();
const stackPort = new URL(stack.supabaseUrl).port;
// Playwright clears output before plugin setup, even on a busy project.
const resultsDir = path.resolve("test-results");
if (!process.env.PHEME_BROWSER_RUN_ID) {
  const defaultReports = path.join(REPO_ROOT, "frontend/playwright-report");
  const reports =
    process.env.PLAYWRIGHT_HTML_OUTPUT_DIR ??
    process.env.PLAYWRIGHT_HTML_REPORT ??
    defaultReports;
  const lastRun = rejectSharedOutput(process.argv, [
    resultsDir,
    defaultReports,
    reports,
  ]);
  const id = `${stackPort}-${randomUUID()}`;
  process.env.PHEME_BROWSER_RUN_ID = id;
  // The environment also sets the output for a CLI-selected HTML reporter.
  process.env.PLAYWRIGHT_HTML_OUTPUT_DIR = path.join(reports, id);
  // An explicit last-run file is the user's own selection.
  if (process.argv.includes("--last-failed") && !lastRun)
    seedLastFailed(resultsDir, stackPort, id);
}
const outputDir = path.join(resultsDir, process.env.PHEME_BROWSER_RUN_ID);
if (process.env.TEST_WORKER_INDEX !== undefined) {
  if (!process.env.PHEME_BROWSER_CLAIM)
    throw new Error("Playwright worker started without a local stack claim.");
  await ownBrowserStack(stack.supabaseUrl);
  // A failed plugin or global setup also gets a .last-run.json, but never
  // reaches an authenticated worker. Only executed runs are retry sources.
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, ".worker-started"), "");
}

// CI and custom URLs bring their own servers; local runs start them here with
// the local stack in the environment, which overrides the apps' .env files.
const managedServers = !process.env.CI && !process.env.PLAYWRIGHT_BASE_URL;
// Playwright registers this private plugin before its webServer plugins and
// tears it down after them, independently of the selected reporters.
const ownership = {
  "@playwright/test": {
    plugins: [
      () =>
        browserStackPlugin(
          stack.supabaseUrl,
          managedServers ? [new URL(baseURL), new URL(apiURL)] : [],
        ),
    ],
  },
};

// `pnpm e2e:prod` serves a production build instead of `next dev`, as CI does.
// The session-token checks in hygiene/ only run on a production build. It
// promises them even with servers started elsewhere, so they fail on a dev
// server instead of skipping (e2e/support/production.ts).
const promisesProduction = process.env.npm_lifecycle_event === "e2e:prod";
if (promisesProduction) process.env.E2E_REQUIRE_PRODUCTION = "1";
const productionBuild = managedServers && promisesProduction;
const frontendPort = new URL(baseURL).port;

const frontendEnv = {
  // Cover server-side fetches, including the dev server's child process.
  NODE_OPTIONS: [
    process.env.NODE_OPTIONS,
    `--require="${path.join(REPO_ROOT, "frontend/e2e/support/next-writes.cjs").replaceAll("\\", "/")}"`,
  ]
    .filter(Boolean)
    .join(" "),
  // Separate builds for the harness stack, the dev stack, and `pnpm dev`.
  NEXT_DIST_DIR: `.next-e2e/${stackPort}`,
  NEXT_PUBLIC_SUPABASE_URL: stack.supabaseUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.anonKey,
  NEXT_PUBLIC_API_URL: apiURL,
  NEXT_PUBLIC_SENTRY_DSN: "",
  SENTRY_DSN: "",
  // A token in the shell would make the production build upload source maps.
  SENTRY_AUTH_TOKEN: "",
};

export default defineConfig({
  ...ownership,
  testDir: "./e2e",
  outputDir,
  globalSetup: "./e2e/global-setup.ts",
  // The fixture accounts are shared, so tests run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { open: process.env.CI ? "never" : "on-failure" }],
    // The root npm commands count passes and skips from it.
    ...(process.env.E2E_RESULTS_FILE
      ? [["json", { outputFile: process.env.E2E_RESULTS_FILE }] as const]
      : []),
  ],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: managedServers
    ? [
        productionBuild
          ? {
              command: `pnpm exec next build && pnpm exec next start --hostname localhost --port ${frontendPort}`,
              wait: { stdout: /Ready in / },
              timeout: 600_000,
              // Show the build's progress; it takes a few minutes.
              stdout: "pipe",
              env: frontendEnv,
            }
          : {
              command: `pnpm exec next dev --hostname localhost --port ${frontendPort}`,
              wait: { stdout: /Ready in / },
              timeout: 180_000,
              env: frontendEnv,
            },
        {
          command: `"${pythonPath()}" -m uvicorn main:app --host 127.0.0.1 --port ${new URL(apiURL).port}`,
          cwd: path.join(REPO_ROOT, "backend"),
          wait: { stderr: /Uvicorn running on / },
          timeout: 60_000,
          env: {
            SUPABASE_URL: stack.supabaseUrl,
            SUPABASE_KEY: stack.anonKey,
            SUPABASE_SERVICE_ROLE_KEY: stack.serviceRoleKey,
            CORS_ORIGINS: JSON.stringify([baseURL]),
            CORS_ORIGIN_REGEX: "",
            SENTRY_DSN: "",
            SENTRY_ENVIRONMENT: "e2e",
            // Contact requests go to the stack's test mailbox (Mailpit).
            CONTACT_RECIPIENT: CONTACT_TEST_INBOX,
            CONTACT_SENDER: CONTACT_TEST_SENDER,
            CONTACT_SMTP_HOST: "127.0.0.1",
            CONTACT_SMTP_PORT: String(mailboxSmtpPort()),
            CONTACT_SMTP_SECURITY: "none",
            CONTACT_SMTP_USERNAME: "",
            CONTACT_SMTP_PASSWORD: "",
            CONTACT_CLIENT_LIMIT_PER_HOUR: "1000",
            CONTACT_OVERALL_LIMIT_PER_HOUR: "1000",
          },
        },
      ]
    : undefined,
});
