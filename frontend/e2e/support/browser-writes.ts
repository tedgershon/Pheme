// Requests from browser pages that may write to the API or the local stack
// are sent by the worker, not by Chromium, so the worker sees every response.
// Pages abort requests, navigate away and close while the server keeps
// processing; the browser's own request events cannot show when an accepted
// write has finished, but the worker's fetch keeps waiting for the response.
//
// A route handler in a test still decides first. fulfill() and abort() never
// reach the server. continue() and fetch() do, so they go through the worker
// too. The browser fixture also installs these hooks on custom contexts.

import type {
  APIRequestContext,
  BrowserContext,
  Page,
  Route,
} from "@playwright/test";
import { isServiceUnderTest, mayWrite, neverSent } from "./request-effects";
import { trackWrite } from "./stack-lock";

type Handler = Parameters<Page["route"]>[1];
type ContinueOptions = Parameters<Route["continue"]>[0];

// The client manages these itself; accept-encoding is left to Node, which
// decodes the body that the page then receives.
const REQUEST_HEADERS_TO_DROP = new Set([
  "accept-encoding",
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "transfer-encoding",
]);
const RESPONSE_HEADERS_TO_DROP = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "transfer-encoding",
]);

// Chromium does not apply CORS to a fulfilled response, so check the
// server's answer the way the browser would have.
function corsAllowed(
  origin: string | undefined,
  url: string,
  response: Response,
) {
  if (!origin || origin === new URL(url).origin) return true;
  const allowed = response.headers.get("access-control-allow-origin");
  return allowed === "*" || allowed === origin;
}

async function send(
  route: Route,
  original: Pick<Route, "fulfill" | "abort">,
  overrides: ContinueOptions = {},
) {
  const request = route.request();
  const url = overrides.url ?? request.url();
  const method = overrides.method ?? request.method();
  const headers = Object.fromEntries(
    Object.entries(overrides.headers ?? request.headers()).filter(
      ([name]) => !REQUEST_HEADERS_TO_DROP.has(name.toLowerCase()),
    ),
  );
  const body =
    overrides.postData === undefined
      ? request.postDataBuffer()
      : Buffer.from(overrides.postData);
  let result: { response: Response; body: Buffer };
  try {
    result = await trackWrite(method, url, async () => {
      const response = await fetch(url, {
        method,
        headers,
        body: body ?? undefined,
        redirect: "manual",
      });
      return { response, body: Buffer.from(await response.arrayBuffer()) };
    });
  } catch (error) {
    // The page sees a failed request either way; trackWrite has recorded
    // whether the server may still have applied it.
    await original
      .abort(neverSent(error) ? "connectionrefused" : "failed")
      .catch(() => {});
    return;
  }
  const { response } = result;
  if (!corsAllowed(headers.origin, url, response)) {
    // As Chromium reports a CORS rejection: net::ERR_FAILED.
    await original.abort("failed").catch(() => {});
    return;
  }
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (!RESPONSE_HEADERS_TO_DROP.has(name)) responseHeaders[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) responseHeaders["set-cookie"] = cookies.join("\n");
  // The page may have aborted the request or closed; the write itself is
  // already confirmed.
  await original
    .fulfill({
      status: response.status,
      headers: responseHeaders,
      body: result.body,
    })
    .catch(() => {});
}

// A handler can resume after its test ended. Playwright then refuses to
// continue or fetch the request, and so does the worker.
function pageClosed(route: Route) {
  try {
    return route.request().frame().page().isClosed();
  } catch {
    return false; // A service worker's request has no frame.
  }
}

const instrumented = new WeakSet<Route>();

/** Makes continue() and fetch() on this route go through the worker. */
function instrument(route: Route): Route {
  if (instrumented.has(route)) return route;
  instrumented.add(route);
  const original = {
    continue: route.continue.bind(route),
    fetch: route.fetch.bind(route),
    fulfill: route.fulfill.bind(route),
    abort: route.abort.bind(route),
  };
  route.continue = async (overrides = {}) => {
    const request = route.request();
    const url = overrides.url ?? request.url();
    if (!mayWrite(overrides.method ?? request.method(), url))
      return original.continue(overrides);
    if (pageClosed(route)) return original.abort().catch(() => {});
    await send(route, original, overrides);
  };
  // Playwright sends this from the driver and buffers the whole response
  // before resolving, so resolution confirms completion.
  route.fetch = async (options = {}) => {
    const request = route.request();
    const url = options.url ?? request.url();
    const method = options.method ?? request.method();
    if (!mayWrite(method, url)) return original.fetch(options);
    if (pageClosed(route)) throw new Error("Cannot fetch after page close.");
    return trackWrite(method, url, () => original.fetch(options));
  };
  return route;
}

const wrappers = new WeakMap<Handler, Handler>();

function wrap(handler: Handler): Handler {
  let wrapped = wrappers.get(handler);
  if (!wrapped) {
    wrapped = (route, request) => handler(instrument(route), request);
    wrappers.set(handler, wrapped);
  }
  return wrapped;
}

// Hand test route handlers instrumented routes. unroute() still finds them.
function instrumentRouting(target: Page | BrowserContext) {
  const route = target.route.bind(target);
  const unroute = target.unroute.bind(target);
  target.route = ((url, handler, options) =>
    route(url, wrap(handler), options)) as typeof target.route;
  target.unroute = ((url, handler) =>
    unroute(
      url,
      handler && (wrappers.get(handler) ?? handler),
    )) as typeof target.unroute;
}

// Playwright's request.get/post/etc. delegate to fetch, which resolves
// after receiving the body. These requests bypass browser routing entirely.
export function trackApiRequests(client: APIRequestContext, baseURL?: string) {
  const send = client.fetch.bind(client);
  client.fetch = (target, options) => {
    const request = typeof target === "string" ? undefined : target;
    const url = new URL(
      typeof target === "string" ? target : target.url(),
      baseURL,
    );
    const method = options?.method ?? request?.method() ?? "GET";
    if (!mayWrite(method, url)) return send(target, options);
    return trackWrite(method, url, () => send(target, options));
  };
}

const tracked = new WeakSet<BrowserContext>();

/**
 * Routes this context's requests to the API and the local stack through the
 * worker. Call before any page opens. The route stays registered until the
 * context closes; Playwright stops dispatching to route handlers then, so no
 * request reaches the network untracked.
 */
export async function trackBrowserWrites(
  context: BrowserContext,
  baseURL?: string,
) {
  if (tracked.has(context)) return;
  tracked.add(context);
  trackApiRequests(context.request, baseURL);
  // Registered first, so it runs after every route a test adds.
  await context.route(isServiceUnderTest, (route) =>
    instrument(route).continue(),
  );
  instrumentRouting(context);
  for (const page of context.pages()) instrumentRouting(page);
  context.on("page", instrumentRouting);
}
