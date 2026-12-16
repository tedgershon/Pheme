// Which requests to the services under test can change state. The worker's
// stack claim stays open until each such request has a response; one whose
// response is lost leaves the claim for manual recovery (docs/MIGRATIONS.md).

import { sameService, mayWrite as serviceMayWrite } from "./http-effects.cjs";
import { localStack, mailboxUrl } from "./local-stack";

export { neverSent } from "./http-effects.cjs";

/** Whether a URL belongs to the API or the local Supabase stack under test. */
export function isServiceUnderTest(url: string | URL): boolean {
  const target = new URL(url);
  return (
    sameService(target, process.env.E2E_API_URL) ||
    sameService(target, localStack().supabaseUrl) ||
    sameService(target, mailboxUrl())
  );
}

export function mayWrite(method: string, url: string | URL): boolean {
  const target = new URL(url);
  if (sameService(target, mailboxUrl()))
    return !/^(GET|HEAD|OPTIONS)$/i.test(method);
  return serviceMayWrite(
    method,
    target,
    process.env.E2E_API_URL,
    localStack().supabaseUrl,
  );
}
