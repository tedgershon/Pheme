// Provisions the fixture accounts on the local stack and checks the servers
// under test use that stack. Safe to repeat: existing accounts are updated.

import {
  FIXTURE_BALANCE,
  FIXTURE_PASSWORD,
  fixtureUsername,
  ROLE_IDS,
  ROLES,
  type Role,
  roleEmail,
} from "./support/local-stack";
import { checkProductionFrontend } from "./support/production";
import { fixtureFetch, runFixtureSetup } from "./support/stack-lock";
import { serviceClient, signInSession } from "./support/supabase";

async function provision(role: Role) {
  const auth = serviceClient().auth.admin;
  const id = ROLE_IDS[role];
  const attributes = {
    email: roleEmail(role),
    password: FIXTURE_PASSWORD,
    email_confirm: true,
    user_metadata: {
      andrew_id: `test-${role.replace("_", "-")}`,
      full_name: `Test ${role}`,
    },
  };
  const existing = await auth.getUserById(id);
  const { error } = existing.data.user
    ? await auth.updateUserById(id, attributes)
    : // The signup trigger creates the profile and its initial grant.
      await auth.createUser({ id, ...attributes });
  if (error) throw new Error(`Could not provision ${role}: ${error.message}`);

  // Roles, balances and names are setup state, written directly. New accounts
  // start with a suggested username to confirm and no display name (#160); the
  // fixtures have finished that step and use fixed names.
  const { error: profileError } = await serviceClient()
    .from("profiles")
    .update({
      role,
      tartan_coin_balance: FIXTURE_BALANCE,
      username: fixtureUsername(role),
      display_name: `Test ${role}`,
      username_confirmed_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (profileError) {
    throw new Error(
      `Could not set the ${role} profile: ${profileError.message}`,
    );
  }
}

export default function globalSetup() {
  return runFixtureSetup(setupFixtures);
}

async function setupFixtures() {
  await checkProductionFrontend(process.env.E2E_BASE_URL as string);
  for (const role of ROLES) await provision(role);

  // A backend pointed at another project rejects local tokens; fail once here
  // with a clear message instead of in every test. The check records a login,
  // so it is a tracked write like any other API request.
  const apiURL = process.env.E2E_API_URL as string;
  const { accessToken } = await signInSession("user");
  let response: Response;
  try {
    response = await fixtureFetch(`${apiURL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new Error(`The backend is not reachable at ${apiURL}.`);
  }
  const profile = response.ok ? await response.json() : null;
  if (profile?.id !== ROLE_IDS.user) {
    throw new Error(
      `The backend at ${apiURL} did not accept a local fixture session (HTTP ${response.status}). ` +
        "Point it at the local Supabase stack (see frontend/README.md).",
    );
  }

  // Playwright can answer preflights itself for routed browser requests.
  // Exercise the real backend policy for the methods and headers api.ts uses.
  const origin = new URL(process.env.E2E_BASE_URL as string).origin;
  if (new URL(apiURL).origin === origin) return;
  for (const [method, path] of [
    ["GET", "/api/auth/me"],
    ["POST", "/api/auth/claim-daily"],
    ["PATCH", "/api/auth/profile"],
    ["PUT", `/api/admin/users/${ROLE_IDS.user}/role`],
    ["DELETE", `/api/notifications/${ROLE_IDS.user}`],
  ]) {
    const preflight = await fixtureFetch(apiURL + path, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    const allowed = (field: string) =>
      preflight.headers
        .get(`access-control-allow-${field}`)
        ?.toLowerCase()
        .split(/\s*,\s*/) ?? [];
    const methods = allowed("methods");
    const headers = allowed("headers");
    if (
      !preflight.ok ||
      preflight.headers.get("access-control-allow-origin") !== origin ||
      (!methods.includes(method.toLowerCase()) && !methods.includes("*")) ||
      !headers.includes("authorization") ||
      (!headers.includes("content-type") && !headers.includes("*"))
    ) {
      throw new Error(
        `The backend at ${apiURL} does not allow ${method} ${path} from ${origin} (CORS preflight HTTP ${preflight.status}). ` +
          "Check the backend's allowed origins, methods and headers.",
      );
    }
  }
}
