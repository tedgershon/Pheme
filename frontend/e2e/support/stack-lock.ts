// Each Playwright process, including workers that perform fixture cleanup, holds
// its own connection. Process exit closes it even when global teardown cannot run.
import { execFileSync } from "node:child_process";
import { createConnection, type Socket } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pythonPath, REPO_ROOT } from "./local-stack";

interface Reservation {
  port: number;
  token: string;
}

async function connect({ port, token }: Reservation): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let reply = "";
    socket.setTimeout(3000, () => socket.destroy(new Error("claim timed out")));
    socket.once("error", reject);
    socket.once("connect", () => socket.write(`${token}\n`));
    socket.once("close", () => reject(new Error("claim connection closed")));
    socket.on("data", (data) => {
      reply += data.toString();
      if (!reply.includes("\n")) return;
      if (reply !== "claimed\n") {
        socket.destroy(new Error("invalid claim response"));
        return;
      }
      socket.setTimeout(0);
      resolve(socket);
    });
  });
}

let heldUrl: string | undefined;
let heldSocket: Socket | undefined;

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
      const socket = await connect(reservation);
      socket.once("close", () => {
        if (heldSocket !== socket) return;
        console.error(
          "Lost ownership of the local Supabase project. Stopping Playwright.",
        );
        process.exit(1);
      });
      socket.unref();
      heldSocket = socket;
      heldUrl = apiUrl;
      process.env.PHEME_BROWSER_CLAIM = JSON.stringify({
        ...reservation,
        apiUrl,
      });
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(100);
    }
  }
}

let fixtureSetup: Promise<void> | undefined;

export function runFixtureSetup(setup: () => Promise<void>) {
  if (!heldSocket || heldSocket.destroyed)
    throw new Error("Playwright fixture setup requires a local stack claim.");
  fixtureSetup = setup().finally(() => {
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
