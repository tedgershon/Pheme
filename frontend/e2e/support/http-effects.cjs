const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** @param {URL} url @param {string | undefined} base */
function sameService(url, base) {
  if (!base) return false;
  const service = new URL(base);
  return (
    url.protocol === service.protocol &&
    url.port === service.port &&
    (url.hostname === service.hostname ||
      (LOOPBACK.has(url.hostname) && LOOPBACK.has(service.hostname)))
  );
}

/**
 * Whether a request may write to the API or the local Supabase stack.
 *
 * Every API request except a CORS preflight counts, whatever its method:
 * GET /api/auth/me records the daily login check-in, and market, resolution
 * and admin queue reads apply due lifecycle transitions. On Supabase, GET and
 * HEAD are reads (PostgREST runs them in read-only transactions), except
 * Auth's verify, authorize and callback redirects and Edge Functions.
 * @param {string} method
 * @param {string | URL} url
 * @param {string | undefined} api
 * @param {string} stack
 */
function mayWrite(method, url, api, stack) {
  const target = new URL(url);
  const verb = method.toUpperCase();
  if (verb === "OPTIONS") return false;
  if (sameService(target, api)) return true;
  if (!sameService(target, stack)) return false;
  if (verb !== "GET" && verb !== "HEAD") return true;
  return /^\/(auth\/v1\/(verify|authorize|callback)|functions\/v1\/)/.test(
    target.pathname,
  );
}

// Failures before any byte of the request left the client. Anything else,
// such as a reset or a timeout after connecting, may follow a commit.
const NOT_SENT =
  /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EADDRNOTAVAIL|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)\b/;

/** True when a client error shows that the server never received the request. */
function neverSent(error) {
  // Playwright may append a call log containing URLs and user data. Only a
  // connection diagnostic, never an arbitrary string in that log, qualifies.
  return (
    NOT_SENT.test(error?.cause?.code ?? "") ||
    NOT_SENT.test(error?.message?.split("\n")[0] ?? "")
  );
}

module.exports = { sameService, mayWrite, neverSent };
