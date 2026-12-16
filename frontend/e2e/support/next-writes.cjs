// Preloaded only in Playwright's managed frontend. A render can keep doing
// work after the browser disconnects. Give each outgoing write its own
// writer connection so even killing the server cannot certify completion.
const { connect } = require("./claim-client.cjs");
const { mayWrite, neverSent } = require("./http-effects.cjs");

const claim = JSON.parse(process.env.PHEME_BROWSER_CLAIM);
const api = process.env.NEXT_PUBLIC_API_URL;
const stack = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!api || !stack || claim.apiUrl !== stack)
  throw new Error("Managed frontend requires a claim for its local stack.");

const send = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request?.url ?? input);
  const method = init?.method ?? request?.method ?? "GET";
  if (!mayWrite(method, url, api, stack)) return send(input, init);

  // No dispatch if the coordinator's session has already ended.
  const writer = await connect(claim, true);
  writer.resume();
  try {
    const response = await send(input, init);
    await response.clone().arrayBuffer();
    writer.end("done\n");
    return response;
  } catch (error) {
    if (neverSent(error)) writer.end("done\n");
    else {
      console.error(
        `Unconfirmed managed frontend write: ${method} ${url.origin}${url.pathname}`,
      );
      writer.destroy();
    }
    throw error;
  }
};
