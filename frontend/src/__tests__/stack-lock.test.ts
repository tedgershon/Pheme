// The browser suite's claim on its Supabase project (e2e/support/stack-lock.ts)
// against real contender processes. Claims live in a temporary directory under
// a made-up project name, so no Docker stack or shared claim is touched.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../../e2e/support/local-stack";
import { claimStack } from "../../e2e/support/stack-lock";

const python =
  process.env.E2E_PYTHON ??
  (process.platform === "win32" ? "python" : "python3");

let lockDir: string;
let project: string;
const contenders: ChildProcess[] = [];

beforeEach(() => {
  lockDir = mkdtempSync(path.join(os.tmpdir(), "stack-lock-vitest-"));
  project = `lock-vitest-${process.pid}`;
});

afterEach(() => {
  for (const child of contenders.splice(0)) child.kill();
  rmSync(lockDir, { recursive: true, force: true });
});

function claim(purpose = "the browser suite") {
  return claimStack("http://127.0.0.1:1", purpose, {
    project,
    lockDir,
    python,
  });
}

/** Claims the project the way the migration harness does, in Python. */
async function harness(): Promise<ChildProcess> {
  const child = spawn(
    python,
    [
      "-c",
      [
        "import sys",
        "sys.path.insert(0, sys.argv[1])",
        "import stack_lock",
        "lease = stack_lock.claim(sys.argv[2], 'the migration harness', lock_dir=sys.argv[3])",
        "print('claimed', flush=True)",
        "sys.stdin.read()",
      ].join("\n"),
      path.join(REPO_ROOT, "scripts/db"),
      project,
      lockDir,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  contenders.push(child);
  const line = await new Promise<string>((resolve) =>
    child.stdout?.once("data", (chunk) => resolve(String(chunk))),
  );
  expect(line.trim()).toBe("claimed");
  return child;
}

describe("claimStack", () => {
  it("refuses a second browser run until the first releases", async () => {
    const release = await claim();
    await expect(claim("another browser run")).rejects.toThrow(
      new RegExp(
        `Supabase project '${project}' is in use by the browser suite \\(pid \\d+.*Nothing was changed`,
      ),
    );
    await release();
    const later = await claim();
    await later();
  });

  it("is refused while the migration harness holds the project", async () => {
    const child = await harness();
    await expect(claim()).rejects.toThrow(
      /is in use by the migration harness \(pid \d+/,
    );
    child.stdin?.end();
    await new Promise((resolve) => child.once("close", resolve));
    const release = await claim();
    await release();
  });

  it("keeps the migration harness out while it holds the project", async () => {
    const release = await claim();
    const refused = spawn(
      python,
      [
        "-c",
        [
          "import sys",
          "sys.path.insert(0, sys.argv[1])",
          "import stack_lock",
          "try:",
          "    stack_lock.claim(sys.argv[2], 'the migration harness', lock_dir=sys.argv[3])",
          "except stack_lock.StackBusy as error:",
          "    print(error)",
        ].join("\n"),
        path.join(REPO_ROOT, "scripts/db"),
        project,
        lockDir,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    let output = "";
    refused.stdout?.on("data", (chunk) => {
      output += chunk;
    });
    await new Promise((resolve) => refused.once("close", resolve));
    expect(output).toMatch(/is in use by the browser suite \(pid \d+/);
    await release();
  });

  it("names an interpreter it cannot start", async () => {
    await expect(
      claimStack("http://127.0.0.1:1", "the browser suite", {
        project,
        lockDir,
        python: "pheme-no-such-python",
      }),
    ).rejects.toThrow(/Could not start pheme-no-such-python/);
  });

  it("passes on the helper's refusal to look up a remote URL", async () => {
    await expect(
      claimStack("https://example.supabase.co", "the browser suite", {
        lockDir,
        python,
      }),
    ).rejects.toThrow(/only for a local stack on a loopback port/);
  });
});
