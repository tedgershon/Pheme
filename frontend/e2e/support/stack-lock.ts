// Claims the local Supabase project a browser run writes to, so a run from
// another worktree, or the migration harness on the same project, is refused
// instead of changing this run's fixtures. scripts/db/stack_lock.py holds the
// claim until its stdin closes, which also happens when this process exits,
// however it exits. Node has no file locks of its own.

import { type ChildProcess, spawn } from "node:child_process";
import type { Socket } from "node:net";
import path from "node:path";
import { pythonPath, REPO_ROOT } from "./local-stack";

const HELPER = path.join(REPO_ROOT, "scripts/db/stack_lock.py");

export interface ClaimOptions {
  /** Claim this project by name instead of finding the one serving apiUrl. */
  project?: string;
  /** Keep claims here instead of the clone's shared git directory (tests). */
  lockDir?: string;
  python?: string;
}

/** Resolves to a release function once the project is claimed. */
export function claimStack(
  apiUrl: string,
  purpose: string,
  options: ClaimOptions = {},
): Promise<() => Promise<void>> {
  const python = options.python ?? pythonPath();
  const args = [
    HELPER,
    "hold",
    ...(options.project
      ? ["--project", options.project]
      : ["--api-url", apiUrl]),
    "--purpose",
    purpose,
    ...(options.lockDir ? ["--lock-dir", options.lockDir] : []),
  ];
  const helper = spawn(python, args, {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  helper.stdout.setEncoding("utf-8");
  helper.stderr.setEncoding("utf-8");
  helper.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  return new Promise((resolve, reject) => {
    let claimed = false;
    let released = false;
    helper.on("error", (error) => {
      reject(
        new Error(
          `Could not start ${python} to claim the local Supabase project: ${error.message}`,
        ),
      );
    });
    helper.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (claimed || !stdout.startsWith("claimed ") || !stdout.includes("\n")) {
        return;
      }
      claimed = true;
      // A note that an earlier run's claim lapsed when it exited.
      if (stderr.trim()) console.warn(stderr.trim());
      // Never keep the runner alive for the helper's sake.
      helper.unref();
      for (const stream of [helper.stdin, helper.stdout, helper.stderr]) {
        (stream as unknown as Socket).unref();
      }
      resolve(() => {
        released = true;
        return release(helper);
      });
    });
    helper.on("close", (code) => {
      if (!claimed) {
        reject(
          new Error(
            stderr.trim() ||
              `${python} ${HELPER} exited with code ${code} before claiming the local Supabase project.`,
          ),
        );
      } else if (!released) {
        console.error(
          `The claim on the local Supabase project ended early (helper exit code ${code}); ` +
            "another run may now change this run's fixtures.",
        );
      }
    });
  });
}

function release(helper: ChildProcess): Promise<void> {
  if (helper.exitCode !== null || helper.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    // Our own helper only; ending it drops the claim.
    const timer = setTimeout(() => helper.kill(), 10_000);
    helper.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    helper.stdin?.end();
  });
}
