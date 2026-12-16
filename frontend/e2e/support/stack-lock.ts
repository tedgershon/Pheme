// An idle runner only coordinates the session. Provisioning and every worker
// must explicitly finish, since HTTP writes can outlive the sending process.
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createConnection, type Socket } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pythonPath, REPO_ROOT } from "./local-stack";
import { mayWrite, neverSent } from "./request-effects";

interface Reservation {
  port: number;
  token: string;
  container?: string;
}

const RECOVERY = "See docs/MIGRATIONS.md#reproducible-verification.";

/** The holder's final answer: no later connection to this claim can succeed. */
class ClaimRefused extends Error {}

function uncertainClaim(container?: string) {
  return (
    `A writer under this run's claim on the local Supabase project${container ? ` (container ${container.slice(0, 12)})` : ""} ` +
    `could not confirm that its writes finished. ${RECOVERY}`
  );
}

async function connect(
  { port, token, container }: Reservation,
  writer: boolean,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let reply = "";
    socket.setTimeout(3000, () => socket.destroy(new Error("claim timed out")));
    socket.once("error", reject);
    socket.once("connect", () =>
      socket.write(`${token}${writer ? " command" : ""}\n`),
    );
    socket.once("close", () => reject(new Error("claim connection closed")));
    const onData = (data: Buffer) => {
      reply += data.toString();
      if (!reply.includes("\n")) return;
      const answer = reply.slice(0, reply.indexOf("\n"));
      if (answer === "uncertain" || answer === "released") {
        reject(
          new ClaimRefused(
            answer === "uncertain"
              ? uncertainClaim(container)
              : "This run's claim on the local Supabase project has already ended.",
          ),
        );
        socket.destroy();
        return;
      }
      if (answer !== "claimed") {
        socket.destroy(new Error("invalid claim response"));
        return;
      }
      socket.off("data", onData);
      socket.pause();
      socket.setTimeout(0);
      // Hand a coalesced notice to the owner only after its listener exists.
      const rest = reply.slice(answer.length + 1);
      if (rest) socket.unshift(Buffer.from(rest));
      resolve(socket);
    };
    socket.on("data", onData);
  });
}

let heldUrl: string | undefined;
let heldSocket: Socket | undefined;
let writer: Socket | undefined;

let stopping = false;
// The holder sends "uncertain" once a writer has disappeared without
// confirming completion. It refuses every later writer, so stop the run the
// way Ctrl+C does: Playwright skips the remaining tests, then runs teardown
// and reporters. The claim stays for manual recovery.
function stopRun(container?: string) {
  if (stopping) return;
  stopping = true;
  console.error(`${uncertainClaim(container)} Stopping the remaining tests.`);
  process.emit("SIGINT");
}

function watchOwnership(
  socket: Socket,
  isWriter: boolean,
  { container }: Reservation,
) {
  if (isWriter) writer = socket;
  // "uncertain" is the only post-handshake message. Its first byte is
  // sufficient even when TCP splits the line across packets.
  socket.once("data", () => {
    if (isWriter)
      uncertain.push("another writer under this claim stopped early");
    else stopRun(container);
  });
  socket.resume();
  socket.once("close", () => {
    if ((isWriter ? writer : heldSocket) !== socket) return;
    console.error(
      "Lost ownership of the local Supabase project. Stopping Playwright.",
    );
    process.exit(1);
  });
}

// Writes that may still be running on the API or the stack. A test can end,
// a page can abort and a browser context can close while the server keeps
// processing, so the worker confirms completion only when every write it
// sent has a response. One without a response stays uncertain.
const pendingWrites = new Set<{ label: string }>();
const uncertain: string[] = [];
const settled: (() => void)[] = [];

/** Runs a request that may write, under this process's stack writer. */
export async function trackWrite<T>(
  method: string,
  url: string | URL,
  request: () => Promise<T>,
): Promise<T> {
  // Auth redirects may include tokens. Playwright errors can also include
  // the entire request (including Authorization) in their call log.
  const target = new URL(url);
  const label = `${method} ${target.origin}${target.pathname}`;
  if (!writer || writer.destroyed)
    throw new Error(`${label} requires an active stack writer.`);
  const write = { label };
  pendingWrites.add(write);
  try {
    return await request();
  } catch (error) {
    if (!neverSent(error)) uncertain.push(label);
    throw error;
  } finally {
    pendingWrites.delete(write);
    if (!pendingWrites.size) for (const resolve of settled.splice(0)) resolve();
  }
}

/** Resolves once no tracked write is waiting for its response. */
export function writesSettled(): Promise<void> {
  if (!pendingWrites.size) return Promise.resolve();
  return new Promise((resolve) => settled.push(resolve));
}

function requestTarget(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  return {
    method: init?.method ?? request?.method ?? "GET",
    url: request?.url ?? String(input),
  };
}

// Fixture helpers and global setup send their requests through this.
export const fixtureFetch: typeof fetch = (input, init) => {
  const { method, url } = requestTarget(input, init);
  if (!mayWrite(method, url)) return fetch(input, init);
  return trackWrite(method, url, async () => {
    const response = await fetch(input, init);
    // fetch resolves on headers. Detect a truncated response even if the
    // SDK never consumes its body.
    await response.clone().arrayBuffer();
    return response;
  });
};

export async function finishBrowserWriter() {
  const socket = writer;
  // Playwright bounds this wait with the test timeout. A write that never
  // answers keeps the writer from confirming; the worker then exits without
  // "done" and the holder refuses automatic reuse.
  if (pendingWrites.size)
    console.error(
      `Waiting for writes to the local stack to finish:\n${[...pendingWrites].map(({ label }) => label).join("\n")}`,
    );
  // Refuse new writes in the same turn that finds none pending.
  while (pendingWrites.size) await writesSettled();
  writer = undefined;
  if (!socket || socket.destroyed || uncertain.length) {
    const message = `Cannot confirm that writes to the local stack finished${uncertain.length ? `:\n${uncertain.join("\n")}` : "."}\n${RECOVERY}`;
    // Closing without "done" stops the run, and Playwright does not report a
    // worker's teardown error after an interruption. Name the writes here.
    if (process.env.TEST_WORKER_INDEX !== undefined) console.error(message);
    socket?.destroy();
    throw new Error(message);
  }
  socket.ref();
  socket.setTimeout(5000, () =>
    socket.destroy(new Error("Stack writer release timed out")),
  );
  const closed = once(socket, "close");
  socket.end("done\n");
  await closed;
}

export async function ownBrowserStack(apiUrl: string) {
  if (heldUrl === apiUrl) return;
  const inherited = process.env.PHEME_BROWSER_CLAIM;
  const reservation = inherited
    ? JSON.parse(inherited)
    : JSON.parse(
        execFileSync(
          pythonPath(),
          [
            path.join(REPO_ROOT, "scripts/db/stack_lock.py"),
            "reserve",
            "--api-url",
            apiUrl,
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
        ),
      );
  if (inherited && reservation.apiUrl !== apiUrl) {
    throw new Error("The inherited claim belongs to a different Supabase URL.");
  }
  // Docker Desktop can publish the port just before the container starts listening.
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const worker = process.env.TEST_WORKER_INDEX !== undefined;
      const socket = await connect(reservation, worker);
      watchOwnership(socket, worker, reservation);
      socket.unref();
      heldSocket = socket;
      heldUrl = apiUrl;
      process.env.PHEME_BROWSER_CLAIM = JSON.stringify({
        ...reservation,
        apiUrl,
      });
      return;
    } catch (error) {
      if (error instanceof ClaimRefused || Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
}

let fixtureSetup: Promise<void> | undefined;

export function runFixtureSetup(setup: () => Promise<void>) {
  if (!heldSocket || heldSocket.destroyed)
    throw new Error("Playwright fixture setup requires a local stack claim.");
  const provision = async () => {
    const reservation = JSON.parse(process.env.PHEME_BROWSER_CLAIM as string);
    watchOwnership(await connect(reservation, true), true, reservation);
    let failure: Error | undefined;
    try {
      await setup();
    } catch (error) {
      failure = error as Error;
    }
    try {
      await finishBrowserWriter();
    } catch (error) {
      // Report why setup failed as well as why the claim stays uncertain.
      if (failure)
        throw new Error(`${failure.message}\n${(error as Error).message}`, {
          cause: failure,
        });
      throw error;
    }
    if (failure) throw failure;
  };
  fixtureSetup = provision().finally(() => {
    fixtureSetup = undefined;
  });
  return fixtureSetup;
}

export async function releaseBrowserStack() {
  if (process.argv.some((arg) => /^--ui($|[=-])/.test(arg))) return;
  // Playwright may start teardown while a cancelled global setup is still
  // awaiting a response. Keep the claim until all its requests have settled.
  await fixtureSetup?.catch(() => {});
  const socket = heldSocket;
  heldSocket = undefined;
  heldUrl = undefined;
  delete process.env.PHEME_BROWSER_CLAIM;
  socket?.destroy();
}

async function rejectOccupiedPort(url: URL) {
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({
      host: url.hostname,
      port: Number(url.port),
    });
    socket.once("connect", () => {
      socket.destroy();
      reject(
        new Error(
          `${url.origin} is already used. Stop the server or set PLAYWRIGHT_BASE_URL to use your own servers.`,
        ),
      );
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
}

export function browserStackPlugin(apiUrl: string, managedUrls: URL[]) {
  let startup: Promise<void> | undefined;
  return {
    name: "Pheme browser stack ownership",
    async setup() {
      startup = ownBrowserStack(apiUrl);
      await startup;
      await Promise.all(managedUrls.map(rejectOccupiedPort));
    },
    async teardown() {
      await startup?.catch(() => {});
      await releaseBrowserStack();
    },
  };
}
