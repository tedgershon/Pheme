// Browser-test fixtures. Import `test` and `expect` from here instead of
// @playwright/test. Every write goes to the local Supabase stack; markets are
// deleted and fixture balances restored after each test.

import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { ROLE_IDS, type Role } from "./support/local-stack";
import { fixtureFetch, writesSettled } from "./support/stack-lock";
import {
  type FixtureSession,
  serviceClient,
  sessionIsValid,
  signInSession,
} from "./support/supabase";
import { test as base } from "./support/worker";

export { expect };
export type { Role };

export interface SeededMarket {
  id: string;
  /** Assigned by the database from the title; the page is /markets/<slug>. */
  slug: string;
  title: string;
  status: string;
  creator_id: string;
  [column: string]: unknown;
}

export type SeedMarketOptions = {
  status?: string;
  creatorRole?: Role;
} & Record<string, unknown>;

/** A fixture account, or "anon" for a request without credentials. */
export type Caller = Role | "anon";

export interface ApiResult {
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: response bodies vary by route.
  body: any;
}

export interface SeedBetOptions {
  role: Role;
  side: "YES" | "NO";
  amount?: number;
}

// Tables whose rows reference a market, deleted child-first before it.
const MARKET_CHILD_TABLES = [
  "dispute_submissions",
  "resolution_votes",
  "community_votes",
  "disputes",
  "bets",
  "transactions",
  "notifications",
];

/** One request to the API under test. Never throws on an error status. */
async function callApi(
  accessToken: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fixtureFetch(`${process.env.E2E_API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON; keep the text.
  }
  return { status: response.status, body: parsed };
}

/** Reuses one Auth session per role per worker to stay under the sign-in rate limit. */
class SessionCache {
  private sessions = new Map<Role, FixtureSession>();

  async get(role: Role): Promise<FixtureSession> {
    const cached = this.sessions.get(role);
    // App sign-out revokes the session; sign in again when that happened.
    if (cached && (await sessionIsValid(cached.accessToken))) return cached;
    const session = await signInSession(role);
    this.sessions.set(role, session);
    return session;
  }
}

/** Rows one test created and the balances to put back afterwards. */
class TestData {
  readonly marketIds: string[] = [];
  private balances = new Map<string, number>();
  private startedAt = new Date().toISOString();

  async snapshot() {
    this.startedAt = new Date().toISOString();
    const { data, error } = await serviceClient()
      .from("profiles")
      .select("id, tartan_coin_balance")
      .in("id", Object.values(ROLE_IDS));
    if (error) throw new Error(`Could not read balances: ${error.message}`);
    for (const row of data)
      this.balances.set(row.id, Number(row.tartan_coin_balance));
  }

  /** Deletes this test's markets and their rows; returns the failures. */
  private async deleteMarkets(): Promise<string[]> {
    const db = serviceClient();
    const failures: string[] = [];
    for (const table of MARKET_CHILD_TABLES) {
      const { error } = await db
        .from(table)
        .delete()
        .in("market_id", this.marketIds);
      if (error) failures.push(`${table}: ${error.message}`);
    }
    const { error } = await db
      .from("markets")
      .delete()
      .in("id", this.marketIds);
    if (error) failures.push(`markets: ${error.message}`);
    return failures;
  }

  async cleanup() {
    // The page's writes are sent by this worker and can outlive its context.
    // Restore fixtures after they have answered.
    await writesSettled();
    const db = serviceClient();
    const failures: string[] = [];
    if (this.marketIds.length) {
      // A request the page sent just before the test ended can still commit
      // rows (such as a dispute concern) after the first pass deleted that
      // table. Try once more after it lands, so a market left behind does not
      // break later tests that expect an empty markets table.
      let marketFailures = await this.deleteMarkets();
      if (marketFailures.length) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        marketFailures = await this.deleteMarkets();
      }
      failures.push(...marketFailures);
    }
    // Daily claims have no market, so remove the ones this test made; otherwise
    // the account counts as "claimed today" for every later test.
    const { error: claimError } = await db
      .from("transactions")
      .delete()
      .in("user_id", Object.values(ROLE_IDS))
      .eq("transaction_type", "daily_claim")
      .gte("created_at", this.startedAt);
    if (claimError) failures.push(`daily claims: ${claimError.message}`);
    const { data, error } = await db
      .from("profiles")
      .select("id, tartan_coin_balance")
      .in("id", [...this.balances.keys()]);
    if (error) failures.push(`profiles: ${error.message}`);
    for (const row of data ?? []) {
      const original = this.balances.get(row.id);
      if (
        original === undefined ||
        Number(row.tartan_coin_balance) === original
      )
        continue;
      const { error: restoreError } = await db
        .from("profiles")
        .update({ tartan_coin_balance: original })
        .eq("id", row.id);
      if (restoreError)
        failures.push(`balance ${row.id}: ${restoreError.message}`);
    }
    if (failures.length) {
      throw new Error(`Fixture cleanup failed:\n${failures.join("\n")}`);
    }
  }
}

interface Fixtures {
  /** Adds the role's session cookies to the browser context. Does not navigate. */
  signInAs: (role: Role, opts?: { creatorOf?: string }) => Promise<void>;
  /** Removes Supabase session cookies and storage from the browser context. */
  signOut: () => Promise<void>;
  /** Inserts a market (setup only). Defaults: open, created by the admin. */
  seedMarket: (opts?: SeedMarketOptions) => Promise<SeededMarket>;
  /** Places a bet through the API, i.e. the transactional place_bet path. Returns the bet ID. */
  seedBet: (market: SeededMarket, opts: SeedBetOptions) => Promise<string>;
  /**
   * Calls the API as a fixture account, or anonymously. Returns the status and
   * parsed body without throwing, so tests can assert rejections.
   */
  apiAs: (
    caller: Caller,
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<ApiResult>;
  /** A fixture account's current access token, for requests the test rewrites. */
  accessTokenFor: (role: Role) => Promise<string>;
  /** Deletes a fixture account's daily-claim ledger rows so it can claim again (setup only). */
  resetDailyClaim: (role: Role) => Promise<void>;
  /** Writes a fixture profile's balance directly (setup only). */
  setBalance: (role: Role, amount: number) => Promise<void>;
  getBalance: (role: Role) => Promise<number>;
  testData: TestData;
  /**
   * "quiet" (default) marks today's daily claim popup as already seen; "live"
   * leaves it to open as it would for a user. Set with `test.use()`.
   */
  claimPopup: "quiet" | "live";
  /** Applies `claimPopup` (automatic). */
  quietClaimPopup: undefined;
}

interface WorkerFixtures {
  sessions: SessionCache;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  sessions: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      await use(new SessionCache());
    },
    { scope: "worker" },
  ],

  testData: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      const data = new TestData();
      await data.snapshot();
      await use(data);
      await data.cleanup();
    },
    { auto: true },
  ],

  // The daily claim popup opens on the first visit of each Eastern day and is
  // modal, so it would hide every page under test from the accessibility tree.
  // Mark it as seen for today before any page script runs. A test of the popup
  // itself sets `test.use({ claimPopup: "live" })`.
  claimPopup: ["quiet", { option: true }],

  quietClaimPopup: [
    async ({ context, claimPopup }, use) => {
      if (claimPopup === "live") {
        await use(undefined);
        return;
      }
      await context.addInitScript(() => {
        try {
          const today = new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/New_York",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date());
          window.localStorage.setItem("pheme:claim-popup", today);
        } catch {
          // about:blank and other opaque origins have no localStorage
        }
      });
      await use(undefined);
    },
    { auto: true },
  ],

  signInAs: async ({ context, sessions, baseURL }, use) => {
    await use(async (role, _opts) => {
      // opts.creatorOf only documents the test's setup; it does not change the session.
      const { cookies } = await sessions.get(role);
      await context.clearCookies({ name: /^sb-/ });
      await context.addCookies(
        cookies.map((cookie) => ({
          ...cookie,
          url: baseURL as string,
          sameSite: "Lax" as const,
        })),
      );
    });
  },

  signOut: async ({ context }, use) => {
    await use(async () => {
      await context.clearCookies({ name: /^sb-/ });
      for (const page of context.pages()) {
        if (!page.url().startsWith("http")) continue;
        await page.evaluate(() => {
          for (const store of [localStorage, sessionStorage]) {
            for (const key of Object.keys(store)) {
              if (key.startsWith("sb-")) store.removeItem(key);
            }
          }
        });
      }
    });
  },

  seedMarket: async ({ testData }, use) => {
    await use(
      async ({ status = "open", creatorRole = "admin", ...fields } = {}) => {
        const { data, error } = await serviceClient()
          .from("markets")
          .insert({
            title: `E2E market ${randomUUID().slice(0, 8)}`,
            description: "Seeded by the browser test fixtures.",
            resolution_criteria: "Resolves according to the test's setup.",
            categories: ["All"],
            close_at: new Date(
              Date.now() + 7 * 24 * 60 * 60 * 1000,
            ).toISOString(),
            creator_id: ROLE_IDS[creatorRole],
            status,
            market_type: "binary",
            ...fields,
          })
          .select()
          .single();
        if (error) throw new Error(`seedMarket failed: ${error.message}`);
        testData.marketIds.push(data.id);
        return data as SeededMarket;
      },
    );
  },

  seedBet: async ({ testData, apiAs }, use) => {
    await use(async (market, { role, side, amount = 10 }) => {
      if (!testData.marketIds.includes(market.id)) {
        throw new Error(
          "seedBet only bets on markets from seedMarket, so teardown can remove them",
        );
      }
      const { status, body } = await apiAs(
        role,
        "POST",
        `/api/markets/${market.id}/bets`,
        { side, amount },
      );
      if (status !== 201) {
        throw new Error(
          `seedBet failed: HTTP ${status} ${JSON.stringify(body)}`,
        );
      }
      return body.bet_id as string;
    });
  },

  apiAs: async ({ sessions }, use) => {
    await use(async (caller, method, path, body) => {
      const token =
        caller === "anon" ? null : (await sessions.get(caller)).accessToken;
      return callApi(token, method, path, body);
    });
  },

  accessTokenFor: async ({ sessions }, use) => {
    await use(async (role) => (await sessions.get(role)).accessToken);
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
  resetDailyClaim: async ({}, use) => {
    await use(async (role) => {
      const { error } = await serviceClient()
        .from("transactions")
        .delete()
        .eq("user_id", ROLE_IDS[role])
        .eq("transaction_type", "daily_claim");
      if (error) throw new Error(`resetDailyClaim failed: ${error.message}`);
    });
  },

  // The auto testData fixture restores the original balance after the test.
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
  setBalance: async ({}, use) => {
    await use(async (role, amount) => {
      const { error } = await serviceClient()
        .from("profiles")
        .update({ tartan_coin_balance: amount })
        .eq("id", ROLE_IDS[role]);
      if (error) throw new Error(`setBalance failed: ${error.message}`);
    });
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from this pattern.
  getBalance: async ({}, use) => {
    await use(async (role) => {
      const { data, error } = await serviceClient()
        .from("profiles")
        .select("tartan_coin_balance")
        .eq("id", ROLE_IDS[role])
        .single();
      if (error) throw new Error(`getBalance failed: ${error.message}`);
      return Number(data.tartan_coin_balance);
    });
  },
});
