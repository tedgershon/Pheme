// Plain Node so the managed Next.js process can use the same protocol as
// the Playwright runner, without requiring Playwright's TypeScript loader.
const { createConnection } = require("node:net");

const RECOVERY = "See docs/MIGRATIONS.md#reproducible-verification.";

/** The holder's final answer: no later connection to this claim can succeed. */
class ClaimRefused extends Error {}

/** @param {string} [container] */
function uncertainClaim(container) {
  return (
    `A writer under this run's claim on the local Supabase project${container ? ` (container ${container.slice(0, 12)})` : ""} ` +
    `could not confirm that its writes finished. ${RECOVERY}`
  );
}

/**
 * @param {{port:number, token:string, container?:string}} reservation
 * @param {boolean} writer
 * @returns {Promise<import("node:net").Socket>}
 */
async function connect({ port, token, container }, writer) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let reply = "";
    socket.setTimeout(3000, () => socket.destroy(new Error("claim timed out")));
    socket.once("error", reject);
    socket.once("connect", () =>
      socket.write(`${token}${writer ? " command" : ""}\n`),
    );
    socket.once("close", () => reject(new Error("claim connection closed")));
    const onData = (data) => {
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

module.exports = { connect, uncertainClaim, ClaimRefused, RECOVERY };
