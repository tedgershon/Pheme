// Which requests to the services under test can change state. The worker's
// stack claim stays open until each such request has a response; one whose
// response is lost leaves the claim for manual recovery (docs/MIGRATIONS.md).

import { localStack, mailboxUrl } from "./local-stack";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function sameService(url: URL, base: string | undefined): boolean {
  if (!base) return false;
  const service = new URL(base);
  return (
    url.protocol === service.protocol &&
    url.port === service.port &&
    (url.hostname === service.hostname ||
      (LOOPBACK.has(url.hostname) && LOOPBACK.has(service.hostname)))
  );
}

/** Whether a URL belongs to the API or the local Supabase stack under test. */
export function isServiceUnderTest(url: string | URL): boolean {
  const target = new URL(url);
  return (
    sameService(target, process.env.E2E_API_URL) ||
    sameService(target, localStack().supabaseUrl) ||
    sameService(target, mailboxUrl())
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
 */
export function mayWrite(method: string, url: string | URL): boolean {
  const target = new URL(url);
  const verb = method.toUpperCase();
  if (verb === "OPTIONS") return false;
  if (sameService(target, process.env.E2E_API_URL)) return true;
  if (sameService(target, mailboxUrl()))
    return verb !== "GET" && verb !== "HEAD";
  if (!sameService(target, localStack().supabaseUrl)) return false;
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
export function neverSent(error: unknown): boolean {
  const { cause, message } = error as {
    cause?: { code?: string };
    message?: string;
  };
  return NOT_SENT.test(cause?.code ?? "") || NOT_SENT.test(message ?? "");
}
