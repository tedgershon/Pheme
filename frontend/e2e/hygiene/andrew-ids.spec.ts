// Andrew IDs are private (#160). Guests and other members see display names on
// rankings, in the public API and in direct Supabase reads; the owner sees
// their own ID marked Private; admin workflows keep their lookups.

import type { Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type SeededMarket, test } from "../fixtures";
import { FIXTURE_PASSWORD, localStack, ROLE_IDS } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

/** Every fixture account's Andrew ID: test-user, test-admin, test-super-admin. */
const ANY_FIXTURE_ID = /test-(user|admin|super-admin)/i;
const OTHER_IDS = /test-(admin|super-admin)/i;

const PUBLIC_JSON = [
  "/api/leaderboard",
  "/api/leaderboard/weekly",
  "/api/leaderboard/points",
  "/api/leaderboard/points?period=all_time",
  "/api/leaderboard/points?period=monthly&category=Buggy",
  "/api/leaderboard/climbers",
  "/api/leaderboard/climbers?period=monthly&category=Clubs",
  "/api/leaderboard/win-streaks",
];

const RANKING_PAGES = ["/", "/leaderboard", "/leaderboard/all"];

/** A Supabase client with the anon key, signed in when a token is given. */
function apiRoleClient(accessToken?: string): SupabaseClient {
  const { supabaseUrl, anonKey } = localStack();
  return createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : undefined,
  });
}

/** The user beats the admin on a resolved market, so both are ranked. */
async function rankUserAndAdmin(
  seedMarket: (opts: { creatorRole: "super_admin" }) => Promise<SeededMarket>,
  seedBet: (
    market: SeededMarket,
    opts: { role: "user" | "admin"; side: "YES" | "NO"; amount: number },
  ) => Promise<string>,
  apiAs: (
    caller: "admin",
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number }>,
) {
  const market = await seedMarket({ creatorRole: "super_admin" });
  await seedBet(market, { role: "user", side: "YES", amount: 20 });
  await seedBet(market, { role: "admin", side: "NO", amount: 20 });
  await serviceClient()
    .from("markets")
    .update({ status: "admin_review" })
    .eq("id", market.id)
    .throwOnError();
  // The super admin created it, so the admin settles it.
  const settled = await apiAs(
    "admin",
    "POST",
    `/api/admin/markets/${market.id}/resolve`,
    { outcome: "YES" },
  );
  expect(settled.status).toBe(200);
}

async function renderedRankings(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  return page.content();
}

test.describe("another account's Andrew ID", () => {
  test("is not on ranking pages for a guest or a peer", async ({
    page,
    signInAs,
    seedMarket,
    seedBet,
    apiAs,
  }) => {
    await rankUserAndAdmin(seedMarket, seedBet, apiAs);

    // A guest: the rankings load, by display name only.
    await page.goto("/leaderboard");
    await expect(page.getByText("Test admin").first()).toBeVisible();
    await expect(page.getByText("Test user").first()).toBeVisible();
    for (const path of RANKING_PAGES) {
      const html = await renderedRankings(page, path);
      expect(html, `${path} as a guest`).not.toMatch(ANY_FIXTURE_ID);
    }

    // A peer on the board sees the same public names, their own row included.
    // Their own session data is in the page for their client, so the markup
    // is checked for the other accounts and the visible text for all three.
    await signInAs("user");
    for (const path of RANKING_PAGES) {
      const html = await renderedRankings(page, path);
      expect(html, `${path} as a peer`).not.toMatch(OTHER_IDS);
      expect(await page.locator("body").innerText(), path).not.toMatch(
        ANY_FIXTURE_ID,
      );
    }
    await page.goto("/leaderboard");
    await expect(page.getByText("Test user").first()).toBeVisible();
  });

  test("is not in public ranking JSON", async ({
    seedMarket,
    seedBet,
    apiAs,
  }) => {
    await rankUserAndAdmin(seedMarket, seedBet, apiAs);
    for (const caller of ["anon", "user"] as const) {
      for (const path of PUBLIC_JSON) {
        const { status, body } = await apiAs(caller, "GET", path);
        expect(status, `${caller} ${path}`).toBe(200);
        const text = JSON.stringify(body);
        expect(text, `${caller} ${path}`).not.toContain("andrew_id");
        expect(text, `${caller} ${path}`).not.toMatch(ANY_FIXTURE_ID);
      }
      // The ranking data still loads.
      const { body } = await apiAs(
        caller,
        "GET",
        "/api/leaderboard/points?period=all_time",
      );
      expect(body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: ROLE_IDS.admin,
            display_name: "Test admin",
          }),
        ]),
      );
    }
  });

  test("cannot be read directly from the database by a guest or a peer", async ({
    accessTokenFor,
  }) => {
    const callers = {
      guest: apiRoleClient(),
      peer: apiRoleClient(await accessTokenFor("user")),
    };
    for (const [who, client] of Object.entries(callers)) {
      const direct = await client
        .from("profiles")
        .select("andrew_id")
        .eq("id", ROLE_IDS.admin);
      expect(direct.error?.code, `${who} reads andrew_id`).toBe("42501");
      const everything = await client.from("profiles").select("*").limit(1);
      expect(everything.error?.code, `${who} reads *`).toBe("42501");
      const joined = await client
        .from("markets")
        .select("id, creator:profiles!creator_id(andrew_id)")
        .limit(1);
      expect(joined.error?.code, `${who} joins andrew_id`).toBe("42501");
      // Own row too: the owner gets their ID from the API, not the table.
      const own = await client
        .from("profiles")
        .select("andrew_id")
        .eq("id", ROLE_IDS.user);
      expect(own.error?.code, `${who} reads the user's andrew_id`).toBe(
        "42501",
      );

      const publicRow = await client
        .from("profiles")
        .select("id, display_name, avatar_url, equipped_badges")
        .eq("id", ROLE_IDS.admin)
        .single();
      expect(publicRow.error).toBeNull();
      expect(publicRow.data?.display_name).toBe("Test admin");

      const ranking = await client.rpc("get_points_leaderboard", {
        p_period: "all_time",
      });
      expect(ranking.error).toBeNull();
      expect(JSON.stringify(ranking.data)).not.toContain("andrew_id");
    }
  });
});

test("the owner sees their own Andrew ID marked Private", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/profile");
  const identity = page.getByRole("region", { name: "Account details" });
  await expect(identity.getByRole("term")).toHaveText(/Andrew ID/);
  const value = identity.getByRole("definition");
  await expect(value).toContainText("test-user");
  await expect(value).toContainText("Private");

  await page.goto("/profile/edit");
  const field = page.getByRole("textbox", { name: "Andrew ID" });
  await expect(field).toHaveValue("test-user");
  await expect(field).toHaveAttribute("readonly", "");
  await expect(field).toHaveAccessibleDescription(/^Private/);
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test("admins keep their existing Andrew ID lookups", async ({
  apiAs,
  seedMarket,
}) => {
  const search = await apiAs(
    "super_admin",
    "GET",
    "/api/admin/users/search?q=test-user",
  );
  expect(search.status).toBe(200);
  expect(search.body).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: ROLE_IDS.user, andrew_id: "test-user" }),
    ]),
  );

  const pending = await seedMarket({
    status: "pending_review",
    creatorRole: "super_admin",
  });
  const review = await apiAs("admin", "GET", "/api/admin/markets/review");
  expect(review.status).toBe(200);
  const row = review.body.pending.find(
    (market: { id: string }) => market.id === pending.id,
  );
  expect(row?.profiles?.andrew_id).toBe("test-super-admin");

  expect((await apiAs("user", "GET", "/api/admin/markets/review")).status).toBe(
    403,
  );
});

test("a new member is 'Pheme member' until they choose a name", async () => {
  const service = serviceClient();
  const andrewId = `e2e-new-${Date.now()}`;
  const email = `${andrewId}@andrew.cmu.edu`;
  const created = await service.auth.admin.createUser({
    email,
    password: FIXTURE_PASSWORD,
    email_confirm: true,
    // Google sends the person's name; it is not adopted as the public name.
    user_metadata: { full_name: "Casey Google" },
  });
  if (created.error || !created.data.user) {
    throw new Error(`Could not create the user: ${created.error?.message}`);
  }
  const userId = created.data.user.id;
  const api = `${process.env.E2E_API_URL}/api/auth`;
  const publicName = async () =>
    (
      await apiRoleClient()
        .from("profiles")
        .select("display_name")
        .eq("id", userId)
        .single()
    ).data?.display_name;
  try {
    expect(await publicName()).toBe("Pheme member");

    const signedIn = await apiRoleClient().auth.signInWithPassword({
      email,
      password: FIXTURE_PASSWORD,
    });
    const token = signedIn.data.session?.access_token;
    expect(token).toBeTruthy();
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    const me = await (await fetch(`${api}/me`, { headers })).json();
    expect(me.andrew_id).toBe(andrewId);
    expect(me.display_name).toBe("Pheme member");

    const saved = await fetch(`${api}/profile`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ display_name: "Casey Chosen" }),
    });
    expect(saved.status).toBe(200);
    expect(await publicName()).toBe("Casey Chosen");
  } finally {
    await service.from("transactions").delete().eq("user_id", userId);
    await service.from("profiles").delete().eq("id", userId);
    await service.auth.admin.deleteUser(userId);
  }
});

test.describe("the sign-in page", () => {
  for (const [label, size] of [
    ["mobile", { width: 390, height: 844 }],
    ["desktop", { width: 1280, height: 800 }],
  ] as const) {
    test(`explains the public display name before sign-in on ${label}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/sign-in?next=%2Fleaderboard");
      const button = page.getByRole("button", { name: "Continue with Google" });
      await expect(button).toBeVisible();
      await expect(button).toHaveAccessibleDescription(
        "Other members see a display name. Your Andrew ID is private. You can choose your display name in Profile.",
      );
      const note = page.getByText("Your Andrew ID is private.");
      await expect(note).toBeInViewport();
    });
  }
});
