import { createServer } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  isServiceUnderTest,
  mayWrite,
  neverSent,
} from "../../e2e/support/request-effects";

const api = "http://localhost:8100";
const stack = "http://127.0.0.1:55321";

beforeEach(() => {
  vi.stubEnv("E2E_API_URL", api);
  vi.stubEnv("E2E_SUPABASE_URL", stack);
  vi.stubEnv("E2E_SUPABASE_ANON_KEY", "test");
  vi.stubEnv("E2E_SUPABASE_SERVICE_ROLE_KEY", "test");
  vi.stubEnv("E2E_SUPABASE_JWT_SECRET", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  // GET /api/auth/me records the login check-in; market reads apply due
  // lifecycle transitions. Every API request but a preflight counts.
  ["GET", `${api}/api/auth/me`, true],
  ["GET", "http://127.0.0.1:8100/api/markets?status=open", true],
  ["GET", `${api}/api/leaderboard`, true],
  ["POST", `${api}/api/auth/claim-daily`, true],
  ["OPTIONS", `${api}/api/auth/me`, false],
  ["get", `${api}/api/markets/resolutions`, true],
  // PostgREST and Auth reads, and writes.
  ["GET", `${stack}/rest/v1/profiles?select=id`, false],
  ["HEAD", `${stack}/rest/v1/markets`, false],
  ["GET", `${stack}/auth/v1/user`, false],
  ["GET", `${stack}/auth/v1/admin/users/1`, false],
  ["POST", `${stack}/rest/v1/rpc/place_bet`, true],
  ["PATCH", `${stack}/rest/v1/profiles?id=eq.1`, true],
  ["DELETE", `${stack}/storage/v1/object/avatars/a.png`, true],
  ["POST", "http://localhost:55321/auth/v1/token?grant_type=password", true],
  ["GET", `${stack}/auth/v1/verify?token=x`, true],
  ["GET", `${stack}/auth/v1/authorize?provider=google`, true],
  ["GET", `${stack}/functions/v1/anything`, true],
  // Pages, assets, the test mailbox and other ports.
  ["POST", "http://localhost:3100/sign-in", false],
  ["GET", "http://localhost:3100/_next/static/chunk.js", false],
  ["DELETE", "http://127.0.0.1:55324/api/v1/messages", true],
  ["GET", "http://127.0.0.1:55324/api/v1/messages", false],
  ["POST", "http://localhost:8000/api/auth/claim-daily", false],
  ["POST", "https://example.com/api/auth/claim-daily", false],
])("%s %s may write: %s", (method, url, expected) => {
  expect(mayWrite(method, url)).toBe(expected);
});

it("routes only the API and the local stack", () => {
  expect(isServiceUnderTest(`${api}/api/markets`)).toBe(true);
  expect(isServiceUnderTest("http://[::1]:55321/rest/v1/x")).toBe(true);
  expect(isServiceUnderTest("http://localhost:3100/markets")).toBe(false);
});

it("separates requests never sent from ones the server may have accepted", async () => {
  const server = createServer((socket) => {
    socket.once("data", () => socket.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const dropped = await fetch(`http://127.0.0.1:${address.port}/`, {
    method: "POST",
    body: "write",
  }).catch((error) => error);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const host of ["127.0.0.1", "localhost"]) {
    const refused = await fetch(`http://${host}:${address.port}/`, {
      method: "POST",
    }).catch((error) => error);
    expect(neverSent(refused), host).toBe(true);
  }
  expect(neverSent(dropped)).toBe(false);
  expect(
    neverSent(new Error("socket hang up\nGET /search?q=ECONNREFUSED")),
  ).toBe(false);
  expect(
    neverSent(new Error("apiRequestContext.fetch: connect ECONNREFUSED ::1")),
  ).toBe(true);
  expect(neverSent(new Error("apiRequestContext.fetch: socket hang up"))).toBe(
    false,
  );
});
