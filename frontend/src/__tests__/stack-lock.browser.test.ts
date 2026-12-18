// Real Docker ownership containers and real Chromium against disposable
// loopback services. Needs Docker, an installed Playwright Chromium and the
// backend's Python. Run with PHEME_TEST_BROWSER_OWNERSHIP=1 (frontend/README.md).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pythonPath, REPO_ROOT } from "../../e2e/support/local-stack";

const enabled = process.env.PHEME_TEST_BROWSER_OWNERSHIP === "1";
const frontend = path.join(REPO_ROOT, "frontend");
const cli = path.join(frontend, "node_modules/@playwright/test/cli.js");
const worker = path.join(frontend, "e2e/support/worker.ts");
// Only named in the claim. No request in these tests goes to this port.
const stackUrl = "http://127.0.0.1:55321";
// stack_holder.DRAINED: every writer confirmed completion.
const DRAINED = "42";

interface Reservation {
  project: string;
  port: number;
  token: string;
  container: string;
}

let tmp: string;
let project: string;
let servers: Server[];
let log: string[];
let gates: Map<string, () => void>;

function listen(server: Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      resolve(`http://127.0.0.1:${address.port}`);
    }),
  );
}

function release(route: string) {
  gates.get(route)?.();
}

/**
 * Stands in for the backend and logs what it accepted and committed. A held
 * route accepts the request but applies its write only once released; a
 * dropped route also closes the connection without answering. /control/*
 * lets a test observe and release routes and is never logged.
 */
function startApi(held: string[] = [], dropped: string[] = []) {
  return listen(
    createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://api");
      res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "*");
        res.setHeader("Access-Control-Allow-Headers", "*");
        res.end();
        return;
      }
      if (url.pathname === "/control/accepted") {
        res.end(
          String(log.includes(`accepted ${url.searchParams.get("route")}`)),
        );
        return;
      }
      if (url.pathname === "/control/release") {
        release(url.searchParams.get("route") ?? "");
        res.end("{}");
        return;
      }
      const route = `${req.method} ${url.pathname}`;
      req.resume();
      req.on("end", async () => {
        log.push(`accepted ${route}`);
        if (held.includes(route) || dropped.includes(route)) {
          if (dropped.includes(route)) res.destroy();
          await new Promise<void>((resolve) => gates.set(route, resolve));
        }
        log.push(`committed ${route}`);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ route }));
      });
    }),
  );
}

// A page that writes through the API when its buttons are pressed, as the
// daily-claim popup does. One click sends two writes.
function startApp(api: string) {
  return listen(
    createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html><title>app</title>
<p id=status></p>
<button id=claim>Claim</button>
<button id=read>Read markets</button>
<script>
const api = ${JSON.stringify(api)};
const show = (text) => { document.getElementById("status").textContent += text + ". "; };
const call = (method, route) =>
  fetch(api + route, { method, headers: { Authorization: "Bearer test" } })
    .then((r) => r.json())
    .then(() => show(method + " " + route + " done"), () => show(method + " " + route + " failed"));
document.getElementById("claim").onclick = () => {
  call("POST", "/api/auth/claim-daily");
  call("POST", "/api/notifications/read");
};
document.getElementById("read").onclick = () => call("GET", "/api/markets");
</script>`);
    }),
  );
}

async function waitFor(event: string) {
  await expect.poll(() => log.includes(event), { timeout: 30_000 }).toBe(true);
}

/** A browser claim, as `stack_lock.py reserve` makes for a local stack. */
function reserve(): Reservation {
  const result = spawnSync(
    pythonPath(),
    [
      "-B",
      "-c",
      "import json, sys, stack_lock; print(json.dumps(stack_lock.reserve(sys.argv[1], 'browser ownership test')))",
      project,
    ],
    {
      cwd: path.join(REPO_ROOT, "scripts/db"),
      encoding: "utf8",
      timeout: 120_000,
    },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

/**
 * A migration-style claimant for the same project. If it acquires the claim,
 * it reports to the API, so this must not block the test's event loop.
 */
function successor(api: string) {
  const child = spawn(
    pythonPath(),
    [
      "-B",
      "scripts/db/stack_lock.py",
      "run",
      "--project",
      project,
      "--",
      pythonPath(),
      "-c",
      "import sys, urllib.request; urllib.request.urlopen(urllib.request.Request(sys.argv[1], method='POST'))",
      `${api}/successor`,
    ],
    { cwd: REPO_ROOT, stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  return new Promise<{ code: number | null; stderr: string }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, stderr }));
    },
  );
}

function holderExit(container: string) {
  return execFileSync("docker", ["wait", container], {
    encoding: "utf8",
    timeout: 60_000,
  }).trim();
}

function writeSpec(name: string, body: string) {
  writeFileSync(
    path.join(tmp, name),
    `const { test } = require(${JSON.stringify(worker)});
const { expect } = require(${JSON.stringify(path.join(frontend, "node_modules/@playwright/test"))});
${body}`,
  );
}

function run(reservation: Reservation, api: string, managedPort?: string) {
  const child = spawn(process.execPath, [cli, "test"], {
    cwd: tmp,
    env: {
      ...process.env,
      CI: "",
      PLAYWRIGHT_BASE_URL: managedPort ? "" : api,
      E2E_FRONTEND_PORT: managedPort,
      E2E_API_URL: managedPort ? `http://127.0.0.1:${managedPort}` : api,
      PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(tmp, "reports"),
      PLAYWRIGHT_HTML_OPEN: "never",
      PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: undefined,
      PHEME_BROWSER_RUN_ID: undefined,
      E2E_SUPABASE_URL: stackUrl,
      E2E_SUPABASE_ANON_KEY: "test",
      E2E_SUPABASE_SERVICE_ROLE_KEY: "test",
      E2E_SUPABASE_JWT_SECRET: "test",
      PHEME_BROWSER_CLAIM: JSON.stringify({ ...reservation, apiUrl: stackUrl }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
    });
  const result = new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, output }));
    },
  );
  return Object.assign(result, { child, output: () => output });
}

/**
 * Resolves once the worker's teardown reports the writes it is waiting for,
 * or once the run has ended without waiting.
 */
async function teardown(completion: ReturnType<typeof run>) {
  await Promise.race([
    expect
      .poll(completion.output, { timeout: 30_000 })
      .toContain("Waiting for writes to the local stack to finish"),
    completion,
  ]);
}

const claimSpec = (app: string) => `test("claim", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  await page.getByRole("button", { name: "Claim" }).click();
  await expect(page.getByText("POST /api/auth/claim-daily done")).toBeVisible({ timeout: 1500 });
});`;

describe.skipIf(!enabled)("browser writes under a real stack claim", () => {
  let containers: string[];

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), "pheme-browser-writes-"));
    project = `test-${randomUUID().replaceAll("-", "")}`;
    servers = [];
    log = [];
    gates = new Map();
    containers = [];
    const base = pathToFileURL(
      path.join(frontend, "playwright.config.mts"),
    ).href;
    // The repository config, ownership plugin and worker fixtures. Worker
    // teardown waits for writes within the test timeout. Fixture account
    // setup needs Supabase, so these runs skip it.
    writeFileSync(
      path.join(tmp, "playwright.config.mts"),
      `import base from ${JSON.stringify(base)};
export default { ...base, testDir: ".", globalSetup: undefined, timeout: 15000, retries: 0, reporter: "list", webServer: undefined };
`,
    );
  });

  afterEach(async () => {
    for (const gate of gates.values()) gate();
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
    );
    // This test's holders by ID, and a successor's holder on its unique name.
    const leftovers = execFileSync(
      "docker",
      ["ps", "-aq", "--filter", `name=^pheme-verification-${project}$`],
      { encoding: "utf8" },
    )
      .split(/\s+/)
      .filter(Boolean);
    for (const id of new Set([...containers, ...leftovers]))
      spawnSync("docker", ["rm", "--force", id]);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 8 });
  });

  function claim() {
    const reservation = reserve();
    containers.push(reservation.container);
    return reservation;
  }

  it.each([true, false])(
    "guards server-side account checks through managed frontend teardown (pending=%s)",
    async (pending) => {
      const route = "GET /api/auth/me";
      const api = await startApi(pending ? [route] : []);
      // Exercise the managed frontend's environment and actual Playwright
      // process teardown, without starting the real app or any database.
      const probe = createServer();
      const port = new URL(await listen(probe)).port;
      await new Promise<void>((resolve) => probe.close(() => resolve()));
      const base = pathToFileURL(
        path.join(frontend, "playwright.config.mts"),
      ).href;
      writeFileSync(
        path.join(tmp, "playwright.config.mts"),
        `
import base from ${JSON.stringify(base)};
const server = base.webServer[0];
export default { ...base, testDir: ".", globalSetup: undefined, retries: 0, reporter: "list",
  webServer: { ...server, command: "node render.cjs", timeout: 15000,
    env: { ...server.env, E2E_API_URL: "${api}", NEXT_PUBLIC_API_URL: "${api}" } } };
`,
      );
      writeFileSync(
        path.join(tmp, "render.cjs"),
        `
setInterval(() => {}, 1000);
const request = fetch(process.env.NEXT_PUBLIC_API_URL + "/api/auth/me").then(r => r.json());
${pending ? 'console.log("Ready in 1ms")' : 'request.then(() => console.log("Ready in 1ms"))'};
`,
      );
      writeSpec(
        "render.spec.cjs",
        `test("render", async () => {
  await expect.poll(() => fetch("${api}/control/accepted?route=GET%20/api/auth/me").then(r => r.text())).toBe("true");
});`,
      );
      const reservation = claim();
      const result = await run(reservation, api, port);
      expect(log, result.output).toContain(`accepted ${route}`);
      expect(log.includes(`committed ${route}`)).toBe(!pending);
      expect(holderExit(reservation.container) === DRAINED, result.output).toBe(
        !pending,
      );
      expect((await successor(api)).code).toBe(pending ? 2 : 0);
      if (!pending) expect(result.code, result.output).toBe(0);
    },
    120_000,
  );

  it("keeps the claim while a write the page sent is still pending", async () => {
    const api = await startApi(["POST /api/auth/claim-daily"]);
    const app = await startApp(api);
    writeSpec("claim.spec.cjs", claimSpec(app));
    const reservation = claim();
    const completion = run(reservation, api);
    await waitFor("accepted POST /api/auth/claim-daily");
    // The second write of the click finished. It cannot release the claim.
    await waitFor("committed POST /api/notifications/read");
    // The assertion fails; ordinary fixture and worker teardown follow.
    await teardown(completion);
    const during = await successor(api);
    expect(during.code, during.stderr).toBe(3);
    expect(during.stderr).toContain("is in use");
    const result = await completion;
    expect(result.code).not.toBe(0);
    expect(result.output).toContain(`POST ${api}/api/auth/claim-daily`);
    expect(log).not.toContain("committed POST /api/auth/claim-daily");
    // The worker could not confirm the write within its teardown time.
    expect(holderExit(reservation.container)).not.toBe(DRAINED);
    const after = await successor(api);
    expect(after.code, after.stderr).toBe(2);
    expect(after.stderr).toContain("Cannot confirm");
    release("POST /api/auth/claim-daily");
    await waitFor("committed POST /api/auth/claim-daily");
    // Finishing later does not confirm it: recovery stays manual.
    expect((await successor(api)).code).toBe(2);
    expect(log).not.toContain("accepted POST /successor");
  }, 120_000);

  it("releases once a pending write finishes during teardown", async () => {
    const api = await startApi(["POST /api/auth/claim-daily"]);
    const app = await startApp(api);
    writeSpec("claim.spec.cjs", claimSpec(app));
    const reservation = claim();
    const completion = run(reservation, api);
    await waitFor("accepted POST /api/auth/claim-daily");
    await teardown(completion);
    expect((await successor(api)).code).toBe(3);
    release("POST /api/auth/claim-daily");
    const result = await completion;
    expect(result.code, result.output).toBe(1);
    expect(holderExit(reservation.container)).toBe(DRAINED);
    const later = await successor(api);
    expect(later.code, later.stderr).toBe(0);
    expect(log.indexOf("committed POST /api/auth/claim-daily")).toBeLessThan(
      log.indexOf("accepted POST /successor"),
    );
  }, 120_000);

  it("refuses reuse after a side-effecting read loses its response", async () => {
    const api = await startApi([], ["GET /api/markets"]);
    const app = await startApp(api);
    writeSpec(
      "read.spec.cjs",
      `test("read", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  await page.getByRole("button", { name: "Read markets" }).click();
  await expect(page.getByText("GET /api/markets failed")).toBeVisible();
});`,
    );
    const reservation = claim();
    const result = await run(reservation, api);
    expect(log).toContain("accepted GET /api/markets");
    expect(log).not.toContain("committed GET /api/markets");
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Cannot confirm");
    expect(holderExit(reservation.container)).not.toBe(DRAINED);
    expect((await successor(api)).code).toBe(2);
  }, 120_000);

  it("tracks writes from a manually created browser context and both request clients", async () => {
    const api = await startApi(
      [],
      ["POST /api/manual", "GET /api/account", "PATCH /api/change"],
    );
    const app = await startApp(api);
    writeSpec(
      "clients.spec.cjs",
      `test("other clients", async ({ browser, request }) => {
  const custom = await browser.newContext({ baseURL: ${JSON.stringify(api)} });
  const page = await custom.newPage();
  await page.goto(${JSON.stringify(app)});
  await page.evaluate((api) => fetch(api + "/api/manual", { method: "POST" }).catch(() => {}), ${JSON.stringify(api)});
  await custom.request.get("/api/account").catch(() => {});
  await request.patch("/api/change").catch(() => {});
  await custom.close();
});`,
    );
    const reservation = claim();
    const result = await run(reservation, api);
    for (const route of [
      "POST /api/manual",
      "GET /api/account",
      "PATCH /api/change",
    ]) {
      expect(log, result.output).toContain(`accepted ${route}`);
      expect(log).not.toContain(`committed ${route}`);
      expect(result.output).toContain(route.replace(" ", ` ${api}`));
    }
    expect(result.code).not.toBe(0);
    expect(holderExit(reservation.container)).not.toBe(DRAINED);
    expect((await successor(api)).code).toBe(2);
  }, 120_000);

  it("releases after completed, mocked, aborted and closed-context requests", async () => {
    const api = await startApi(["POST /api/held", "GET /api/markets"]);
    const app = await startApp(api);
    const control = (action: string, route: string) =>
      `fetch(${JSON.stringify(`${api}/control/${action}?route=`)} + encodeURIComponent(${JSON.stringify(route)})).then((r) => r.text())`;
    writeSpec(
      "controls.spec.cjs",
      `const send = (page, method, route) =>
  page.evaluate(([api, method, route]) =>
    fetch(api + route, { method }).then((r) => r.status, (e) => e.name),
    [${JSON.stringify(api)}, method, route]);

// Chromium reports net::ERR_NETWORK_CHANGED on a runner whose network changes mid-run.
test.describe.configure({ retries: 1 });

test("confirmed client requests release normally", async ({ context, request }) => {
  expect((await context.request.get("/api/account")).status()).toBe(200);
  expect((await request.patch("/api/change")).status()).toBe(200);
});
test("mocked and aborted by a route never reach the API", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  await page.route("**/api/mocked", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/refused", (route) => route.abort());
  await page.route("**/api/gated", () => new Promise(() => {}));
  expect(await send(page, "POST", "/api/mocked")).toBe(503);
  expect(await send(page, "POST", "/api/refused")).toBe("TypeError");
  send(page, "POST", "/api/gated").catch(() => {});
});

test("a handler that resumes after its page closed sends nothing", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  let entered, resume, done;
  const handling = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { resume = resolve; });
  const finished = new Promise((resolve) => { done = resolve; });
  await page.route("**/api/late", async (route) => {
    entered();
    await gate;
    await route.continue().catch(() => {});
    done();
  });
  send(page, "POST", "/api/late").catch(() => {});
  await handling;
  await page.context().close();
  resume();
  await finished;
});

test("handlers that continue or fetch reach the API", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  await page.route("**/api/continued", (route) => route.continue({ method: "PATCH" }));
  await page.route("**/api/fetched", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { replaced: true } });
  });
  expect(await send(page, "POST", "/api/continued")).toBe(200);
  expect(await send(page, "POST", "/api/fetched")).toBe(200);
});

test("the page aborts a side-effecting read", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  const outcome = page.evaluate((api) => {
    const controller = new AbortController();
    const read = fetch(api + "/api/markets", { signal: controller.signal }).then(() => "read", (e) => e.name);
    setTimeout(() => controller.abort(), 200);
    return read;
  }, ${JSON.stringify(api)});
  expect(await outcome).toBe("AbortError");
  expect(await ${control("accepted", "GET /api/markets")}).toBe("true");
  await ${control("release", "GET /api/markets")};
});

test("the context closes during a write", async ({ page }) => {
  await page.goto(${JSON.stringify(app)});
  send(page, "POST", "/api/held").catch(() => {});
  await expect.poll(() => ${control("accepted", "POST /api/held")}).toBe("true");
  await page.context().close();
  await ${control("release", "POST /api/held")};
});`,
    );
    const reservation = claim();
    const result = await run(reservation, api);
    expect(result.code, result.output).toBe(0);
    for (const route of ["mocked", "refused", "gated", "late"])
      expect(log.join("\n")).not.toContain(`/api/${route}`);
    for (const route of [
      "PATCH /api/continued",
      "POST /api/fetched",
      "GET /api/markets",
      "POST /api/held",
    ])
      expect(log).toContain(`committed ${route}`);
    expect(holderExit(reservation.container)).toBe(DRAINED);
    expect((await successor(api)).code).toBe(0);
  }, 120_000);

  it("stops the run promptly when a worker dies before confirming", async () => {
    const api = await startApi();
    const markers = path.join(tmp, "markers");
    writeSpec(
      "a.spec.cjs",
      `test("dies", () => { process.kill(process.pid, "SIGKILL"); });`,
    );
    for (const name of ["b", "c"])
      writeSpec(
        `${name}.spec.cjs`,
        `test("${name}", () => { require("node:fs").appendFileSync(${JSON.stringify(markers)}, "${name}\\n"); });`,
      );
    const reservation = claim();
    const started = Date.now();
    const result = await run(reservation, api);
    const elapsed = Date.now() - started;
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("docs/MIGRATIONS.md");
    expect(result.output).toContain(reservation.container.slice(0, 12));
    expect(existsSync(markers)).toBe(false);
    // Before the fix, each remaining file retried its claim for 15 seconds.
    expect(elapsed).toBeLessThan(25_000);
    expect(holderExit(reservation.container)).not.toBe(DRAINED);
    expect((await successor(api)).code).toBe(2);
  }, 120_000);
});

it.skipIf(!enabled).each(["redirect", "guest"] as const)(
  "rejects a signed-in page that changes to %s before capture",
  async (change) => {
    const { chromium } = await import("@playwright/test");
    const { captureSignedInPage } = await import(
      "../../e2e/support/signed-in-page"
    );
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("http://capture.test/**", async (route) => {
        const signedIn = new URL(route.request().url()).pathname === "/profile";
        await route.fulfill({
          contentType: "text/html",
          body: signedIn
            ? '<h1>Profile</h1><button aria-label="Account menu">Account</button>'
            : "<h1>Sign in</h1>",
        });
      });
      const response = await page.goto("http://capture.test/profile");
      const heading = page.getByRole("heading", { name: "Profile" });
      const html = await captureSignedInPage(
        page,
        response,
        "/profile",
        heading,
      );
      expect(html).toContain("Account menu");
      const secondResponse = await page.goto("http://capture.test/profile");
      await page.evaluate((change) => {
        setTimeout(() => {
          if (change === "redirect") location.assign("/sign-in");
          else document.querySelector("button")?.remove();
        }, 50);
      }, change);
      await expect(
        captureSignedInPage(page, secondResponse, "/profile", heading),
      ).rejects.toThrow(change === "redirect" ? "toHaveURL" : "toBeVisible");
    } finally {
      await browser.close();
    }
  },
  20_000,
);

it.skipIf(!enabled)(
  "rejects a guest transition after visible markers passed",
  async () => {
    const { chromium } = await import("@playwright/test");
    const { captureSignedInPage } = await import(
      "../../e2e/support/signed-in-page"
    );
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("http://capture.test/profile", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<h1>Profile</h1><button aria-label="Account menu">Account</button>',
        }),
      );
      const response = await page.goto("http://capture.test/profile");
      const evaluate = page.evaluate.bind(page);
      const capture = vi
        .spyOn(page, "evaluate")
        .mockImplementationOnce(async (fn, arg) => {
          // The helper has found both elements. Detach the menu before its one
          // document evaluation, leaving the pathname and heading intact.
          await evaluate(() => document.querySelector("button")?.remove());
          return evaluate(fn, arg);
        });
      try {
        await expect(
          captureSignedInPage(
            page,
            response,
            "/profile",
            page.getByRole("heading"),
          ),
        ).rejects.toThrow("/profile was signed in at capture");
        expect(capture).toHaveBeenCalledTimes(1);
      } finally {
        capture.mockRestore();
      }
    } finally {
      await browser.close();
    }
  },
  20_000,
);
