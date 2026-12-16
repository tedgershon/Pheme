import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as httpServer } from "node:http";
import { createServer, type Server, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { REPO_ROOT } from "../../e2e/support/local-stack";

const frontend = path.join(REPO_ROOT, "frontend");
const cli = path.join(frontend, "node_modules/@playwright/test/cli.js");
const apiUrl = "http://127.0.0.1:55321";
let tmp: string;
let sentinel: string;
let serverUrl: string;
let probes: string[];
let http: Server;

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing port");
  return address.port;
}

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "pheme-browser-claim-"));
  sentinel = path.join(tmp, "results", "first-run.trace");
  mkdirSync(path.dirname(sentinel));
  writeFileSync(sentinel, "first run");
  probes = [];
  http = httpServer((req, res) => {
    probes.push(req.url ?? "");
    res.end("ready");
  });
  serverUrl = `http://127.0.0.1:${await listen(http)}`;
  // Exercise the repository config loader. All servers, results and fixture
  // actions in this derived config belong exclusively to this test.
  const base = pathToFileURL(path.join(frontend, "playwright.config.mts")).href;
  writeFileSync(
    path.join(tmp, "playwright.config.mts"),
    `
import base from ${JSON.stringify(base)};
export default { ...base, testDir: ".", outputDir: "./results", globalSetup: undefined,
  timeout: 15000, retries: 0,
  reporter: [...(process.env.OVERRIDE_REPORTERS ? [] : [base.reporter[0]]), ["list"],
    ...(process.env.TEST_REPORTER ? [[process.env.TEST_REPORTER]] : [])],
  webServer: { url: ${JSON.stringify(serverUrl)}, command: "unused",
    reuseExistingServer: !process.env.FAIL_SERVER_START } };
`,
  );
  writeFileSync(
    path.join(tmp, "worker.spec.cjs"),
    `
const { test } = require(${JSON.stringify(path.join(frontend, "node_modules/@playwright/test"))});
const fs = require("node:fs"), path = require("node:path");
test("fixture writer", async () => {
  fs.writeFileSync(path.join(__dirname, "ready"), "");
  while (!fs.existsSync(path.join(__dirname, "continue"))) await new Promise(r => setTimeout(r, 25));
  fs.writeFileSync(path.join(__dirname, "wrote"), "");
});
`,
  );
});

it.each(["test failure", "server startup failure"])(
  "releases the runner before serving the report after %s",
  async (failure) => {
    const { broker, port, sockets } = await startBroker();
    const reporter = path.join(tmp, "reporter.cjs");
    writeFileSync(
      reporter,
      `const fs = require("node:fs"), path = require("node:path");
     module.exports = class {
       async onExit() {
         fs.writeFileSync(path.join(__dirname, "report-open"), "");
         while (!fs.existsSync(path.join(__dirname, "close-report")))
           await new Promise(r => setTimeout(r, 25));
       }
     }`,
    );
    writeFileSync(
      path.join(tmp, "worker.spec.cjs"),
      `const { test } = require(${JSON.stringify(path.join(frontend, "node_modules/@playwright/test"))});
     test("failure", () => { throw new Error("fixture failure"); });`,
    );
    const completion = run({
      ...(failure === "test failure"
        ? { OVERRIDE_REPORTERS: "1" }
        : { FAIL_SERVER_START: "1" }),
      TEST_REPORTER: reporter,
      PHEME_BROWSER_CLAIM: JSON.stringify({
        apiUrl,
        port,
        token: "test-token",
      }),
    });
    try {
      await Promise.race([
        expect
          .poll(() => existsSync(path.join(tmp, "report-open")), {
            timeout: 90_000,
          })
          .toBe(true),
        completion.then(({ output }) => {
          throw new Error(output);
        }),
      ]);
      expect(sockets.length).toBeGreaterThan(0);
      await expect
        .poll(() => sockets.every((socket) => socket.destroyed), {
          timeout: 10_000,
        })
        .toBe(true);
    } finally {
      writeFileSync(path.join(tmp, "close-report"), "");
      const result = await completion;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => broker.close(() => resolve()));
      expect(result.code).toBe(1);
    }
  },
  120_000,
);

afterEach(async () => {
  await new Promise<void>((resolve) => http.close(() => resolve()));
  rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function run(env: Record<string, string>, preload?: string) {
  const child = spawn(
    process.execPath,
    [...(preload ? ["--require", preload] : []), cli, "test"],
    {
      cwd: tmp,
      env: {
        ...process.env,
        CI: "1",
        E2E_SUPABASE_URL: apiUrl,
        E2E_SUPABASE_ANON_KEY: "test",
        E2E_SUPABASE_SERVICE_ROLE_KEY: "test",
        E2E_SUPABASE_JWT_SECRET: "test",
        PHEME_BROWSER_CLAIM: "",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
    });
  return new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, output }));
    },
  );
}

it("refuses a busy stack before probing a server or cleaning the first run's output", async () => {
  // Only replace the Docker reservation subprocess. The Python suite tests its
  // real contention result; Playwright controls all startup ordering here.
  const preload = path.join(tmp, "busy.cjs");
  writeFileSync(
    preload,
    `
const cp = require("node:child_process"), original = cp.execFileSync;
cp.execFileSync = function(bin, args, ...rest) {
  if (args?.includes("reserve") && args.includes(${JSON.stringify(apiUrl)}))
    throw new Error("project is in use by the first run");
  return original.call(this, bin, args, ...rest);
};
require("node:module").syncBuiltinESMExports();
`,
  );
  const result = await run({}, preload);
  expect(result.code).toBe(1);
  expect(result.output).toContain("project is in use by the first run");
  expect(probes).toEqual([]);
  expect(existsSync(sentinel)).toBe(true);
}, 30_000);

async function startBroker() {
  const sockets: Socket[] = [];
  const broker = createServer((socket) => {
    socket.on("error", (error: NodeJS.ErrnoException) => {
      // Windows can reset the remaining socket when Playwright exits.
      if (error.code !== "ECONNRESET") throw error;
    });
    socket.once("data", (data) => {
      if (data.toString() !== "test-token\n") return socket.destroy();
      sockets.push(socket);
      socket.write("claimed\n");
    });
  });
  return { sockets, broker, port: await listen(broker) };
}

it("keeps a connection in the active worker and stops on ownership loss", async () => {
  const { broker, port, sockets } = await startBroker();
  const completion = run({
    PHEME_BROWSER_CLAIM: JSON.stringify({ apiUrl, port, token: "test-token" }),
  });
  try {
    await Promise.race([
      expect
        .poll(() => existsSync(path.join(tmp, "ready")), { timeout: 20_000 })
        .toBe(true),
      completion.then(({ output }) => {
        throw new Error(output);
      }),
    ]);
    expect(
      sockets.filter((socket) => !socket.destroyed).length,
    ).toBeGreaterThanOrEqual(2);
    expect(probes.length).toBeGreaterThan(0);
    expect(existsSync(sentinel)).toBe(false);
    // The runner connected first, before it could launch a worker. Leave it
    // alive so a worker must detect the loss itself and report a failed run.
    for (const worker of sockets.slice(1)) worker.destroy();
    const result = await completion;
    expect(result.code).toBe(1);
    expect(result.output).toContain("Lost ownership");
    expect(existsSync(path.join(tmp, "wrote"))).toBe(false);
  } finally {
    writeFileSync(path.join(tmp, "continue"), "");
    for (const socket of sockets) socket.destroy();
    await completion;
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 30_000);
