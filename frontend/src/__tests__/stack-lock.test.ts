import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as httpServer } from "node:http";
import {
  createConnection,
  createServer,
  type Server,
  type Socket,
} from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { rejectSharedOutput } from "../../e2e/support/last-failed";
import { REPO_ROOT, ROLE_IDS } from "../../e2e/support/local-stack";

const frontend = path.join(REPO_ROOT, "frontend");
const cli = path.join(frontend, "node_modules/@playwright/test/cli.js");
const worker = path.join(frontend, "e2e/support/worker.ts");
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
  sentinel = path.join(tmp, "test-results", "first-run", "first-run.trace");
  mkdirSync(path.dirname(sentinel), { recursive: true });
  writeFileSync(sentinel, "first run");
  probes = [];
  http = httpServer((req, res) => {
    probes.push(req.url ?? "");
    if (req.url === "/api/build-mode") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ mode: "development" }));
    } else {
      res.end("ready");
    }
  });
  serverUrl = `http://127.0.0.1:${await listen(http)}`;
  // Exercise the repository config loader. All servers, results and fixture
  // actions in this derived config belong exclusively to this test.
  const base = pathToFileURL(path.join(frontend, "playwright.config.mts")).href;
  writeFileSync(
    path.join(tmp, "playwright.config.mts"),
    `
import base from ${JSON.stringify(base)};
export default { ...base, testDir: ".",
  globalSetup: process.env.TEST_REAL_SETUP ? ${JSON.stringify(path.join(frontend, "e2e/global-setup.ts"))} : process.env.TEST_GLOBAL_SETUP, timeout: 15000, retries: 0, reporter: "list",
  webServer: process.env.TEST_REAL_SETUP ? undefined : process.env.TEST_MANAGED_SERVER ? [base.webServer[0]] :
    process.env.TEST_STARTUP_FAILURE ? { command: "exit 7", wait: { stdout: /ready/ } } :
    { url: ${JSON.stringify(serverUrl)}, command: "unused", reuseExistingServer: true } };
`,
  );
  writeFileSync(
    path.join(tmp, "worker.spec.cjs"),
    `
const { test } = require(${JSON.stringify(worker)});
const fs = require("node:fs"), path = require("node:path");
test("fixture writer", async () => {
  fs.writeFileSync(path.join(__dirname, "ready"), "");
  while (!fs.existsSync(path.join(__dirname, "continue"))) await new Promise(r => setTimeout(r, 25));
  fs.writeFileSync(path.join(__dirname, "wrote"), "");
});
`,
  );
});

it.each([
  ["test failure", "fixture failure"],
  ["taken development port", "is already used"],
  ["taken production port", "is already used"],
  ["child startup failure", "was not able to start"],
])(
  "releases the runner before serving the report after %s",
  async (failure, errorMessage) => {
    const { broker, port, sockets } = await startBroker();
    const reporter = path.join(tmp, "reporter.cjs");
    writeFileSync(
      reporter,
      `const fs = require("node:fs"), path = require("node:path");
     module.exports = class {
       onTestEnd(test, result) {
         const attachment = result.attachments.find(a => a.name === "evidence");
         if (attachment) fs.writeFileSync(path.join(__dirname, "attachment-path"), attachment.path);
       }
       async onEnd() {
         if (!fs.existsSync(path.join(__dirname, "attachment-path"))) return;
         fs.writeFileSync(path.join(__dirname, "building-report"), "");
         while (!fs.existsSync(path.join(__dirname, "build-report")))
           await new Promise(r => setTimeout(r, 25));
         const attachment = fs.readFileSync(path.join(__dirname, "attachment-path"), "utf8");
         fs.writeFileSync(path.join(__dirname, "report-evidence"), fs.readFileSync(attachment));
       }
       async onExit() {
         fs.writeFileSync(path.join(__dirname, "report-open"), "");
         while (!fs.existsSync(path.join(__dirname, "close-report")))
           await new Promise(r => setTimeout(r, 25));
       }
     }`,
    );
    writeFileSync(
      path.join(tmp, "worker.spec.cjs"),
      `const { test } = require(${JSON.stringify(worker)});
     const fs = require("node:fs");
     test("failure", async ({}, info) => {
       const evidence = info.outputPath("evidence.txt");
       fs.mkdirSync(require("node:path").dirname(evidence), { recursive: true });
       fs.writeFileSync(evidence, process.env.SUCCESSOR ? "successor" : "first run");
       await info.attach("evidence", { path: evidence });
       if (!process.env.SUCCESSOR) throw new Error("fixture failure");
     });`,
    );
    const completion = run(
      {
        ...(failure.startsWith("taken") ? { TEST_MANAGED_SERVER: "1" } : {}),
        ...(failure === "child startup failure"
          ? { TEST_STARTUP_FAILURE: "1" }
          : {}),
        npm_lifecycle_event:
          failure === "taken production port" ? "e2e:prod" : "e2e",
        PHEME_BROWSER_CLAIM: reservation(port),
      },
      undefined,
      [`--reporter=list,${reporter}`],
    );
    try {
      if (failure === "test failure") {
        await expect
          .poll(() => existsSync(path.join(tmp, "building-report")), {
            timeout: 60_000,
          })
          .toBe(true);
        await expect.poll(() => checkContention(port)).toBe("available");
        const successor = await run({
          PHEME_BROWSER_CLAIM: reservation(port),
          SUCCESSOR: "1",
        });
        expect(successor.code, successor.output).toBe(0);
        writeFileSync(path.join(tmp, "build-report"), "");
      }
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
      if (failure === "test failure") {
        expect(readFileSync(path.join(tmp, "report-evidence"), "utf8")).toBe(
          "first run",
        );
      }
    } finally {
      writeFileSync(path.join(tmp, "build-report"), "");
      writeFileSync(path.join(tmp, "close-report"), "");
      const result = await completion;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => broker.close(() => resolve()));
      expect(result.code).toBe(1);
      expect(result.output).toContain(errorMessage);
    }
  },
  120_000,
);

it("rejects an external dev server for a focused production run", async () => {
  const { broker, port, sockets } = await startBroker();
  try {
    const result = await run(
      {
        TEST_REAL_SETUP: "1",
        PHEME_BROWSER_CLAIM: reservation(port),
        npm_lifecycle_event: "e2e:prod",
      },
      undefined,
      ["-g", "fixture writer"],
    );
    expect(result.code).toBe(1);
    expect(result.output).toContain("requires a production build");
    expect(probes).toEqual(["/api/build-mode"]);
    expect(existsSync(path.join(tmp, "ready"))).toBe(false);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 30_000);

afterEach(async () => {
  await new Promise<void>((resolve) => http.close(() => resolve()));
  rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function reservation(port: number) {
  return JSON.stringify({ apiUrl, port, token: "test-token" });
}

function run(
  env: Record<string, string>,
  preload?: string,
  args: string[] = [],
) {
  // Windows keeps the first case-insensitive match, so pnpm's uppercase
  // NPM_LIFECYCLE_EVENT=test can shadow the simulated e2e:prod invocation.
  const { NPM_LIFECYCLE_EVENT: _, ...inherited } = process.env;
  const child = spawn(
    process.execPath,
    [...(preload ? ["--require", preload] : []), cli, "test", ...args],
    {
      cwd: tmp,
      env: {
        ...inherited,
        CI: "",
        PLAYWRIGHT_BASE_URL: env.TEST_MANAGED_SERVER ? "" : serverUrl,
        E2E_FRONTEND_PORT: new URL(serverUrl).port,
        PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(tmp, "reports"),
        PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: undefined,
        PHEME_BROWSER_RUN_ID: undefined,
        E2E_SUPABASE_URL: apiUrl,
        E2E_SUPABASE_ANON_KEY: "test",
        E2E_SUPABASE_SERVICE_ROLE_KEY: "test",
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
  const result = new Promise<{ code: number | null; output: string }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, output }));
    },
  );
  return Object.assign(result, { child });
}

function refuseReservation() {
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
  return preload;
}

it.each(["", "1"])(
  "preserves evidence and skips probes on contention (CI=%s)",
  async (CI) => {
    const report = path.join(tmp, "reports", "first-run", "index.html");
    mkdirSync(path.dirname(report), { recursive: true });
    writeFileSync(report, "first report");
    const result = await run(
      { CI, PLAYWRIGHT_HTML_OPEN: "never" },
      refuseReservation(),
      ["--reporter=list,html"],
    );
    expect(result.code).toBe(1);
    expect(result.output).toContain("project is in use by the first run");
    expect(probes).toEqual([]);
    expect(existsSync(sentinel)).toBe(true);
    expect(readFileSync(report, "utf8")).toBe("first report");
  },
  30_000,
);

// An earlier run's worker marker, retry selection and trace.
function earlierRun() {
  const dir = path.join(tmp, "test-results", "55321-existing");
  mkdirSync(dir, { recursive: true });
  const files = [".worker-started", ".last-run.json", "trace.zip"].map((name) =>
    path.join(dir, name),
  );
  writeFileSync(files[0], "");
  writeFileSync(files[1], JSON.stringify({ failedTests: ["earlier"] }));
  writeFileSync(files[2], "trace");
  return files;
}

// Each path stays inside this test's directory, even if the check regresses.
it.each([
  ["the results directory", ["--output", "test-results"]],
  ["the HTML report directory", ["--output", "reports"]],
])(
  "rejects an output override that shares earlier evidence (%s)",
  async (_name, output) => {
    const evidence = earlierRun();
    const report = path.join(tmp, "reports", "first-run", "index.html");
    mkdirSync(path.dirname(report), { recursive: true });
    writeFileSync(report, "first report");
    const result = await run({}, refuseReservation(), [
      ...output,
      "--last-failed",
    ]);
    for (const file of [sentinel, ...evidence])
      expect(existsSync(file), file).toBe(true);
    expect(result.code).toBe(1);
    expect(readFileSync(report, "utf8")).toBe("first report");
    expect(readFileSync(evidence[1], "utf8")).toBe(
      JSON.stringify({ failedTests: ["earlier"] }),
    );
    expect(result.output).toMatch(/--output|--last-failed-file/);
    expect(result.output).toContain("test-results");
    expect(result.output).not.toContain("project is in use");
    expect(probes).toEqual([]);
  },
  30_000,
);

it.each([
  ["by its absolute path", (dir: string) => ["--output", dir]],
  [
    "inside it",
    (dir: string) => [`--output=${path.join(dir, "55321-existing")}`],
  ],
  ["above it", (dir: string) => ["--output", path.dirname(dir)]],
  [
    "as the last of two options",
    (dir: string) => ["--output", path.join(tmp, "safe"), `--output=${dir}`],
  ],
  [
    "through a directory alias",
    (dir: string) => {
      symlinkSync(dir, path.join(tmp, "alias"), "junction");
      return ["--output", path.join(tmp, "alias", "55321-existing")];
    },
  ],
  [
    "as a previous retry file",
    (dir: string) => [
      "--last-failed-file",
      path.join(dir, "55321-existing", ".last-run.json"),
    ],
  ],
])(
  "rejects an override that reaches the results directory %s",
  (_name, args) => {
    earlierRun();
    const results = path.join(tmp, "test-results");
    expect(() =>
      rejectSharedOutput(args(results), [results, path.join(tmp, "reports")]),
    ).toThrow("could overwrite another run's evidence");
  },
);

it("keeps a separate output directory and earlier evidence", async () => {
  const evidence = earlierRun();
  const { broker, port, sockets } = await startBroker();
  writeFileSync(
    path.join(tmp, "worker.spec.cjs"),
    `const { test } = require(${JSON.stringify(worker)});
     test("passes", () => {});`,
  );
  try {
    const separate = path.join(tmp, "elsewhere");
    const result = await run(
      { PHEME_BROWSER_CLAIM: reservation(port) },
      undefined,
      ["--output", separate],
    );
    expect(result.code, result.output).toBe(0);
    expect(existsSync(path.join(separate, ".last-run.json"))).toBe(true);
    for (const file of [sentinel, ...evidence])
      expect(existsSync(file), file).toBe(true);
    expect(await checkContention(port)).toBe("available");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 60_000);

it("retries only the original failure after contention and failed startup", async () => {
  const { broker, port, sockets } = await startBroker();
  const env = { PHEME_BROWSER_CLAIM: reservation(port) };
  writeFileSync(
    path.join(tmp, "worker.spec.cjs"),
    `
const { test } = require(${JSON.stringify(worker)});
test("passes first time", () => {
  if (process.env.RETRY) throw new Error("unexpected retry");
});
test("needs retry", () => {
  if (!process.env.RETRY) throw new Error("original failure");
  require("node:fs").writeFileSync("retried", "yes");
});
`,
  );
  try {
    const first = await run(env);
    expect(first.code, first.output).toBe(1);
    expect(first.output).toContain("original failure");
    const busy = await run({}, refuseReservation(), ["--last-failed"]);
    expect(busy.code).toBe(1);
    expect(busy.output).toContain("project is in use");
    const failed = await run({ ...env, TEST_STARTUP_FAILURE: "1" });
    expect(failed.code, failed.output).toBe(1);
    expect(failed.output).toContain("was not able to start");
    const retry = await run({ ...env, RETRY: "1" }, undefined, [
      "--last-failed",
    ]);
    expect(retry.code, retry.output).toBe(0);
    expect(readFileSync(path.join(tmp, "retried"), "utf8")).toBe("yes");
    expect(retry.output).toContain("1 passed");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 90_000);

/**
 * Models scripts/db/stack_holder.py. Once a writer disappears without
 * confirming completion, the holder answers every later client "uncertain"
 * and tells connected clients. `dropFirst` closes that many connections
 * without an answer, as Docker Desktop can before the holder listens.
 */
async function startBroker({ dropFirst = 0 } = {}) {
  const sockets: Socket[] = [];
  const state = { uncertain: false, lateGreetings: 0, dropped: 0 };
  const broker = createServer((socket) => {
    socket.on("error", (error: NodeJS.ErrnoException) => {
      // Windows can reset the remaining socket when Playwright exits.
      if (error.code !== "ECONNRESET") throw error;
    });
    socket.once("data", (data) => {
      const greeting = data.toString();
      if (greeting === "contender\n") {
        socket.end(
          state.uncertain
            ? "uncertain\n"
            : sockets.some((held) => !held.destroyed)
              ? "busy\n"
              : "available\n",
        );
        return;
      }
      const command = greeting === "test-token command\n";
      if (!command && greeting !== "test-token\n") return socket.destroy();
      if (state.dropped < dropFirst) {
        state.dropped++;
        return socket.destroy();
      }
      if (state.uncertain) {
        state.lateGreetings++;
        socket.end("uncertain\n");
        return;
      }
      if (command) {
        let completed = false;
        socket.once("data", (message) => {
          completed = message.toString() === "done\n";
        });
        socket.once("close", () => {
          if (completed || state.uncertain) return;
          state.uncertain = true;
          for (const held of sockets) {
            if (held.destroyed) continue;
            // TCP can split one notification across arbitrary chunks.
            held.write("unc");
            setTimeout(() => {
              if (!held.destroyed) held.write("ertain\n");
            }, 10);
          }
        });
      }
      sockets.push(socket);
      socket.write("claimed\n");
    });
  });
  return { sockets, broker, state, port: await listen(broker) };
}

async function checkContention(port: number) {
  const socket = createConnection({ host: "127.0.0.1", port });
  return new Promise<string>((resolve, reject) => {
    socket.once("error", reject);
    socket.once("connect", () => socket.write("contender\n"));
    socket.once("data", (data) => resolve(data.toString().trim()));
  });
}

it.each(["setup", "worker cleanup", "lost response"])(
  "refuses a successor during an unconfirmed profile write (%s)",
  async (phase) => {
    const { broker, port, sockets } = await startBroker();
    let accept: () => void = () => {};
    const accepted = new Promise<void>((resolve) => {
      accept = resolve;
    });
    let committed = false;
    let commit: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      commit = resolve;
    });
    const service = httpServer(async (req, res) => {
      if (req.method === "PATCH" && req.url === "/rest/v1/profiles") {
        accept();
        if (phase === "lost response") res.destroy();
        await pending;
        committed = true;
      }
      res.end();
    });
    const endpoint = `http://127.0.0.1:${await listen(service)}`;
    const preload = path.join(tmp, "pending.cjs");
    writeFileSync(
      preload,
      `
const original = global.fetch;
let balance = 1000;
global.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.origin !== ${JSON.stringify(apiUrl)}) return original(input, init);
  if (url.pathname.startsWith("/auth/v1/admin/users/"))
    return Response.json({ id: url.pathname.split("/").pop() });
  if (url.pathname === "/rest/v1/profiles" && init.method === "GET")
    return Response.json([{id: "example", tartan_coin_balance: balance--}]);
  return original(${JSON.stringify(endpoint)} + url.pathname, init);
};
`,
    );
    const cleanup = phase === "worker cleanup";
    if (cleanup) {
      writeFileSync(
        path.join(tmp, "worker.spec.cjs"),
        `
require("./pending.cjs");
const { test } = require(${JSON.stringify(path.join(frontend, "e2e/fixtures.ts"))});
test.use({ quietClaimPopup: async ({}, use) => use(undefined) });
test("restore the original balance", async () => {
  setInterval(() => {
    if (require("node:fs").existsSync("interrupt-worker")) process.kill(process.pid, "SIGKILL");
  }, 25).unref();
});
`,
      );
    }
    const completion = run(
      {
        PHEME_BROWSER_CLAIM: reservation(port),
        ...(!cleanup && {
          TEST_GLOBAL_SETUP: path.join(frontend, "e2e/global-setup.ts"),
        }),
      },
      preload,
    );
    try {
      await Promise.race([
        accepted,
        completion.then(({ output }) => {
          throw new Error(output);
        }),
      ]);
      if (cleanup) writeFileSync(path.join(tmp, "interrupt-worker"), "");
      if (phase === "setup") completion.child.kill("SIGKILL");
      const result = await completion;
      expect(result.code).not.toBe(0);
      if (phase === "lost response")
        expect(result.output).toContain(
          "Cannot confirm that writes to the local stack finished:\nPATCH",
        );
      await expect.poll(() => checkContention(port)).toBe("uncertain");
      expect(committed).toBe(false);
      commit();
      await expect.poll(() => committed).toBe(true);
      expect(await checkContention(port)).toBe("uncertain");
    } finally {
      commit();
      if (completion.child.exitCode === null && !completion.child.killed)
        completion.child.kill();
      await completion;
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        [broker, service].map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
      );
    }
  },
  60_000,
);

it("holds ownership while cancelled fixture provisioning finishes", async () => {
  const { broker, port, sockets } = await startBroker();
  const preload = path.join(tmp, "interrupt.cjs");
  writeFileSync(
    preload,
    `
const fs = require("node:fs"), path = require("node:path");
const sleep = require("node:timers/promises").setTimeout;
const marker = (name) => path.join(__dirname, name);
let firstLookup = true;
const original = global.fetch;
global.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.origin !== ${JSON.stringify(apiUrl)}) return original(input, init);
  if (url.pathname.startsWith("/auth/v1/admin/users/")) {
    if (firstLookup) {
      firstLookup = false;
      process.emit("SIGINT");
      await sleep(0);
      fs.writeFileSync(marker("interrupted"), "");
      while (!fs.existsSync(marker("resume-lookup"))) await sleep(25);
    }
    if (init.method !== "GET") fs.appendFileSync(marker("fixture-writes"), "auth\\n");
    return Response.json({ id: url.pathname.split("/").pop() });
  }
  if (url.pathname === "/rest/v1/profiles") {
    fs.appendFileSync(marker("fixture-writes"), "profile\\n");
    return new Response(null, { status: 204 });
  }
  return Response.json({ message: "test sign-in ends setup" }, { status: 400 });
};
`,
  );
  const completion = run(
    {
      PHEME_BROWSER_CLAIM: reservation(port),
      TEST_GLOBAL_SETUP: path.join(frontend, "e2e/global-setup.ts"),
    },
    preload,
  );
  try {
    await Promise.race([
      expect
        .poll(() => existsSync(path.join(tmp, "interrupted")), {
          timeout: 60_000,
        })
        .toBe(true),
      completion.then(({ output }) => {
        throw new Error(output);
      }),
    ]);
    expect(await checkContention(port)).toBe("busy");
    expect(existsSync(path.join(tmp, "fixture-writes"))).toBe(false);
    writeFileSync(path.join(tmp, "resume-lookup"), "");
    const result = await completion;
    expect(result.code).toBe(130);
    expect(readFileSync(path.join(tmp, "fixture-writes"), "utf8")).toBe(
      "auth\nprofile\n".repeat(3),
    );
    expect(await checkContention(port)).toBe("available");
  } finally {
    writeFileSync(path.join(tmp, "resume-lookup"), "");
    for (const socket of sockets) socket.destroy();
    await completion;
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 90_000);

it("keeps a connection in the active worker and stops on ownership loss", async () => {
  const { broker, port, sockets } = await startBroker();
  const completion = run({
    PHEME_BROWSER_CLAIM: reservation(port),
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
    expect(existsSync(sentinel)).toBe(true);
    // The runner connected first, before it could launch a worker. Leave it
    // alive so a worker must detect the loss itself and report a failed run.
    for (const worker of sockets.slice(1)) worker.destroy();
    const result = await completion;
    // The worker exits; the holder's notice then interrupts the run.
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Lost ownership");
    expect(result.output).toContain("Stopping the remaining tests");
    expect(existsSync(path.join(tmp, "wrote"))).toBe(false);
    await expect.poll(() => checkContention(port)).toBe("uncertain");
  } finally {
    writeFileSync(path.join(tmp, "continue"), "");
    for (const socket of sockets) socket.destroy();
    await completion;
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 30_000);

/**
 * Stands in for local Supabase below the fixtures' request tracking, in the
 * runner and in workers: account provisioning, sign-in and fixture rows.
 * Requests named in `forward` ("GET /auth/v1/admin/users/:id") go to `endpoint`.
 */
function stubSupabase(endpoint: string, forward: string[] = []) {
  const preload = path.join(tmp, "supabase.cjs");
  writeFileSync(
    preload,
    `
const original = global.fetch;
const user = { id: ${JSON.stringify(ROLE_IDS.user)}, aud: "authenticated", role: "authenticated",
  email: "user@example.test", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const session = { access_token: "token", token_type: "bearer", expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "refresh", user };
global.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.origin !== ${JSON.stringify(apiUrl)}) return original(input, init);
  const method = init.method ?? "GET";
  const route = method + " " + url.pathname.replace(/[0-9a-f-]{36}$/, ":id");
  if (${JSON.stringify(forward)}.includes(route))
    return original(${JSON.stringify(endpoint)} + url.pathname + url.search, init);
  if (url.pathname.startsWith("/auth/v1/admin/users"))
    return Response.json({ id: url.pathname.split("/").pop() });
  if (url.pathname === "/auth/v1/token") return Response.json(session);
  if (url.pathname === "/auth/v1/user") return Response.json(user);
  if (url.pathname === "/rest/v1/profiles" && method === "GET")
    return Response.json([{ id: user.id, tartan_coin_balance: 1000 }]);
  return new Response(null, { status: 204 });
};
`,
  );
  return preload;
}

/** An HTTP service whose `held` route accepts a request, drops the connection
 * and applies its write only once the test calls `commit()`. */
async function startDroppingService(held: string, truncate = false) {
  const state = { accepted: false, committed: false };
  let commit: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    commit = resolve;
  });
  const service = httpServer(async (req, res) => {
    if (`${req.method} ${req.url}` === held) {
      state.accepted = true;
      if (truncate) {
        res.writeHead(200, { "Content-Length": "100" });
        await new Promise<void>((resolve) => res.write("{", () => resolve()));
      }
      res.destroy();
      await pending;
      state.committed = true;
      return;
    }
    res.end();
  });
  const endpoint = `http://127.0.0.1:${await listen(service)}`;
  return { service, endpoint, state, commit };
}

it.each([
  ["global setup's account check", "setup"],
  ["a fixture's market read", "fixture"],
  ["a fixture's partially received market read", "truncated"],
])(
  "refuses a successor after %s loses its response",
  async (_name, phase) => {
    const { broker, port, sockets } = await startBroker();
    const held =
      phase === "setup" ? "GET /api/auth/me" : "GET /api/markets?limit=1";
    const { service, endpoint, state, commit } = await startDroppingService(
      held,
      phase === "truncated",
    );
    const preload = stubSupabase(endpoint);
    if (phase !== "setup") {
      writeFileSync(
        path.join(tmp, "worker.spec.cjs"),
        `require(${JSON.stringify(preload)});
const { test } = require(${JSON.stringify(path.join(frontend, "e2e/fixtures.ts"))});
test.use({ quietClaimPopup: async ({}, use) => use(undefined) });
test("reads markets", async ({ apiAs }) => {
  await apiAs("user", "GET", "/api/markets?limit=1").catch(() => {});
});`,
      );
    }
    const completion = run(
      {
        PHEME_BROWSER_CLAIM: reservation(port),
        E2E_API_URL: endpoint,
        ...(phase === "setup" && {
          TEST_GLOBAL_SETUP: path.join(frontend, "e2e/global-setup.ts"),
        }),
      },
      preload,
    );
    try {
      const result = await completion;
      // GET /api/auth/me records a login check-in; market reads apply due
      // lifecycle transitions. The service accepted the request.
      expect(state.accepted, result.output).toBe(true);
      expect(result.code).not.toBe(0);
      if (phase === "setup")
        expect(result.output).toContain("backend is not reachable");
      expect(result.output).toContain("Cannot confirm");
      expect(state.committed).toBe(false);
      expect(await checkContention(port)).toBe("uncertain");
      commit();
      await expect.poll(() => state.committed).toBe(true);
      expect(await checkContention(port)).toBe("uncertain");
    } finally {
      commit();
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        [broker, service].map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
      );
    }
  },
  60_000,
);

it.each([
  ["the backend is down", "refused"],
  ["a read-only fixture lookup loses its response", "read"],
  ["the backend accepts the fixture session", "verified"],
  ["the backend refuses a mutation preflight", "cors"],
])(
  "releases normally when %s during setup",
  async (_name, kind) => {
    const { broker, port, sockets } = await startBroker();
    let lookups = 0;
    const service = httpServer((req, res) => {
      if (kind === "read" && req.url?.startsWith("/auth/v1/admin/users/")) {
        lookups++;
        return res.destroy();
      }
      if (req.url === "/api/auth/me" || req.method === "OPTIONS") {
        res.setHeader(
          "Access-Control-Allow-Origin",
          req.headers.origin ?? "none",
        );
        if (req.method === "OPTIONS") {
          const method = req.headers["access-control-request-method"];
          res.setHeader("Access-Control-Allow-Methods", method ?? "");
          res.setHeader(
            "Access-Control-Allow-Headers",
            "Authorization, Content-Type",
          );
          if (kind === "cors" && method === "PATCH") res.statusCode = 400;
        }
        return res.end(
          req.method === "GET" ? JSON.stringify({ id: ROLE_IDS.user }) : "",
        );
      }
      res.end();
    });
    const endpoint = `http://127.0.0.1:${await listen(service)}`;
    const preload = stubSupabase(
      endpoint,
      kind === "read" ? ["GET /auth/v1/admin/users/:id"] : [],
    );
    // A closed port: the request is refused before it is sent.
    const down = createServer();
    const closed = `http://127.0.0.1:${await listen(down)}`;
    await new Promise<void>((resolve) => down.close(() => resolve()));
    writeFileSync(
      path.join(tmp, "worker.spec.cjs"),
      `const { test } = require(${JSON.stringify(worker)});
       test("passes", () => {});`,
    );
    try {
      const result = await run(
        {
          PHEME_BROWSER_CLAIM: reservation(port),
          TEST_GLOBAL_SETUP: path.join(frontend, "e2e/global-setup.ts"),
          E2E_API_URL: kind === "refused" ? closed : endpoint,
        },
        preload,
      );
      expect(result.output).not.toContain("Cannot confirm");
      if (kind === "refused") {
        expect(result.code).not.toBe(0);
        expect(result.output).toContain("backend is not reachable");
      } else if (kind === "cors") {
        expect(result.code).not.toBe(0);
        expect(result.output).toContain("PATCH");
        expect(result.output).toContain("CORS preflight HTTP 400");
      } else expect(result.code, result.output).toBe(0);
      // Auth reports a dropped lookup as a missing account, so setup goes on
      // to provision it. The read cannot have left a write pending.
      if (kind === "read") expect(lookups).toBeGreaterThan(0);
      expect(await checkContention(port)).toBe("available");
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => broker.close(() => resolve()));
      await new Promise<void>((resolve) => service.close(() => resolve()));
    }
  },
  60_000,
);

it("stops a live session on a fragmented terminal notice", async () => {
  const { broker, port, sockets } = await startBroker();
  const completion = run({ PHEME_BROWSER_CLAIM: reservation(port) });
  try {
    await expect
      .poll(() => existsSync(path.join(tmp, "ready")), { timeout: 20_000 })
      .toBe(true);
    sockets[0].write("unc");
    // Hold the remainder until the runner has acted on the first fragment.
    const result = await completion;
    expect(result.output).toContain("Stopping the remaining tests");
    expect(result.code).not.toBe(0);
    expect(existsSync(path.join(tmp, "wrote"))).toBe(false);
  } finally {
    writeFileSync(path.join(tmp, "continue"), "");
    for (const socket of sockets) socket.destroy();
    await completion;
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 45_000);

// Playwright makes a worker's artifacts folder and then forks it. This holds the
// stop until that starts for the replacement, so it lands between the two.
function stopWhileReplacementStarts() {
  const preload = path.join(tmp, "slow-replacement.cjs");
  writeFileSync(
    preload,
    `
const fs = require("node:fs");
const mkdir = fs.promises.mkdir, emit = process.emit;
let starting;
const replacement = new Promise((resolve) => { starting = resolve; });
process.emit = function (event, ...args) {
  if (event !== "SIGINT") return emit.call(this, event, ...args);
  replacement.then(() => emit.call(this, event, ...args));
  return true;
};
fs.promises.mkdir = async (dir, options) => {
  if (String(dir).endsWith(".playwright-artifacts-1")) {
    fs.writeFileSync(${JSON.stringify(path.join(tmp, "delayed"))}, "");
    starting();
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return mkdir(dir, options);
};
`,
  );
  return preload;
}

it.each([
  ["", false],
  [", even while its replacement is starting", true],
])(
  "stops the remaining files after a worker dies without confirming%s",
  async (_name, delayed) => {
    const { broker, port, sockets, state } = await startBroker();
    const markers = path.join(tmp, "markers");
    rmSync(path.join(tmp, "worker.spec.cjs"));
    writeFileSync(
      path.join(tmp, "a.spec.cjs"),
      `const { test } = require(${JSON.stringify(worker)});
     test("dies", () => { process.kill(process.pid, "SIGKILL"); });`,
    );
    for (const name of ["b", "c"])
      writeFileSync(
        path.join(tmp, `${name}.spec.cjs`),
        `const { test } = require(${JSON.stringify(worker)});
       test("${name}", () => { require("node:fs").appendFileSync(${JSON.stringify(markers)}, "${name}"); });`,
      );
    try {
      const result = await run(
        { PHEME_BROWSER_CLAIM: reservation(port) },
        delayed ? stopWhileReplacementStarts() : undefined,
      );
      expect(existsSync(path.join(tmp, "delayed"))).toBe(delayed);
      expect(result.code).not.toBe(0);
      expect(existsSync(markers)).toBe(false);
      // Each replacement worker asks once and stops, rather than retrying its
      // claim for 15 seconds.
      expect(state.lateGreetings).toBeLessThanOrEqual(2);
      expect(result.output).toContain("could not confirm");
      expect(result.output).toContain("docs/MIGRATIONS.md");
      expect(await checkContention(port)).toBe("uncertain");
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => broker.close(() => resolve()));
    }
  },
  90_000,
);

it("retries claim connections closed while the holder starts", async () => {
  const { broker, port, sockets, state } = await startBroker({ dropFirst: 3 });
  writeFileSync(
    path.join(tmp, "worker.spec.cjs"),
    `const { test } = require(${JSON.stringify(worker)});
     test("passes", () => {});`,
  );
  try {
    const result = await run({ PHEME_BROWSER_CLAIM: reservation(port) });
    expect(result.code, result.output).toBe(0);
    expect(state.dropped).toBe(3);
    expect(await checkContention(port)).toBe("available");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  }
}, 60_000);
