// Public usernames, optional display names and private Andrew IDs (#160).
// Guests and other users see a username, under a display name when one is set,
// on rankings, in the public API and in direct Supabase reads. The owner sees
// their own Andrew ID, locked and marked Private. Admin lookups still work. A
// new user confirms a username on first sign-in before reaching their page.

import type { Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type SeededMarket, test } from "../fixtures";
import {
  FIXTURE_PASSWORD,
  fixtureUsername,
  localStack,
  ROLE_IDS,
} from "../support/local-stack";
import { serviceClient, signInEmailSession } from "../support/supabase";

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

/** A fresh account that has not finished first sign-in, removed afterwards. */
async function withNewUser(
  run: (user: { id: string; email: string }) => Promise<void>,
) {
  const service = serviceClient();
  const email = `e2e-new-${Date.now()}@andrew.cmu.edu`;
  const created = await service.auth.admin.createUser({
    email,
    password: FIXTURE_PASSWORD,
    email_confirm: true,
    // Google sends the person's name; it is not adopted as a public name.
    user_metadata: { full_name: "Casey Google" },
  });
  if (created.error || !created.data.user) {
    throw new Error(`Could not create the user: ${created.error?.message}`);
  }
  const id = created.data.user.id;
  try {
    await run({ id, email });
  } finally {
    await service.from("transactions").delete().eq("user_id", id);
    await service.from("profiles").delete().eq("id", id);
    await service.auth.admin.deleteUser(id);
  }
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

    // A guest: the rankings load, by display name and username.
    await page.goto("/leaderboard");
    await expect(page.getByText("Test admin").first()).toBeVisible();
    await expect(page.getByText("Test user").first()).toBeVisible();
    for (const path of RANKING_PAGES) {
      const html = await renderedRankings(page, path);
      expect(html, `${path} as a guest`).not.toMatch(ANY_FIXTURE_ID);
    }

    // A peer on the board sees the same public identity, their own row
    // included. Their own session data is in the page for their client, so
    // the markup is checked for the other accounts and the visible text for
    // all three.
    await signInAs("user");
    for (const path of RANKING_PAGES) {
      const html = await renderedRankings(page, path);
      expect(html, `${path} as a peer`).not.toMatch(OTHER_IDS);
      expect(await page.locator("body").innerText(), path).not.toMatch(
        ANY_FIXTURE_ID,
      );
    }
  });

  test("is not in public ranking JSON, which carries the username", async ({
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
      const { body } = await apiAs(
        caller,
        "GET",
        "/api/leaderboard/points?period=all_time",
      );
      expect(body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: ROLE_IDS.admin,
            username: fixtureUsername("admin"),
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
        .select("id, username, display_name, avatar_url, equipped_badges")
        .eq("id", ROLE_IDS.admin)
        .single();
      expect(publicRow.error).toBeNull();
      expect(publicRow.data).toMatchObject({
        username: fixtureUsername("admin"),
        display_name: "Test admin",
      });

      const ranking = await client.rpc("get_points_leaderboard", {
        p_period: "all_time",
      });
      expect(ranking.error).toBeNull();
      expect(JSON.stringify(ranking.data)).not.toContain("andrew_id");
    }
  });
});

test.describe("public identity on the leaderboard", () => {
  const person = (
    position: number,
    username: string,
    display_name: string | null,
  ) => ({
    rank: position,
    id: `rank-${position}`,
    username,
    display_name,
    points: 100 - position,
    avatar_url: null,
    equipped_badges: {},
    display_badges: [],
  });
  // Two pairs share a display name; two users have none.
  const ranking = [
    person(1, "alpha1", "Same Name"),
    person(2, "bravo2", "Same Name"),
    person(3, "charlie3", null),
    person(4, "delta4", "Same Name"),
    person(5, "echo5", "Same Name"),
    person(6, "foxtrot6", null),
  ];

  test("shows the display name over the username, or the username once", async ({
    page,
  }) => {
    await page.route("**/api/leaderboard/points?*", (route) =>
      route.fulfill({ json: ranking }),
    );
    await page.route("**/api/leaderboard/win-streaks?*", (route) =>
      route.fulfill({
        json: ranking.slice(2, 4).map((entry) => ({
          ...entry,
          current_streak: 3,
          longest_streak: 3,
        })),
      }),
    );
    // The server prefetches the URL it renders; switching the period makes
    // the browser fetch the mocked ranking.
    await page.goto("/leaderboard/all");
    await page.getByRole("button", { name: "This week" }).click();
    await expect(page).toHaveURL(/\/leaderboard$/);

    // Ranking rows: the username sits where the Andrew ID used to be.
    const row = (username: string) =>
      page.getByRole("listitem").filter({ hasText: username });
    await expect(row("delta4")).toContainText("Same Name");
    await expect(row("echo5")).toContainText("Same Name");
    await expect(row("foxtrot6").getByText("foxtrot6")).toHaveCount(1);
    await expect(row("foxtrot6")).not.toContainText("Same Name");

    // Podium: the main label only, with the username when no name is set.
    await expect(
      page.getByText("charlie3", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("Same Name").first()).toBeVisible();

    // A compact rail uses the same main label.
    const streaks = page.getByRole("region", { name: /Hot streaks/i });
    await expect(streaks.getByText("charlie3", { exact: true })).toBeVisible();
    await expect(streaks.getByText("Same Name", { exact: true })).toBeVisible();
  });

  test("two users can share a display name and clearing it shows the username", async ({
    apiAs,
    seedMarket,
    seedBet,
  }) => {
    await rankUserAndAdmin(seedMarket, seedBet, apiAs);
    const original = {
      user: (await apiAs("user", "GET", "/api/auth/me")).body.display_name,
      admin: (await apiAs("admin", "GET", "/api/auth/me")).body.display_name,
    };
    try {
      for (const role of ["user", "admin"] as const) {
        const saved = await apiAs(role, "PATCH", "/api/auth/profile", {
          display_name: "Same Name",
        });
        expect(saved.status).toBe(200);
      }
      const shared = (
        await apiAs("anon", "GET", "/api/leaderboard/points?period=all_time")
      ).body.filter(
        (entry: { id: string }) =>
          entry.id === ROLE_IDS.user || entry.id === ROLE_IDS.admin,
      );
      expect(
        shared.map((entry: { display_name: string }) => entry.display_name),
      ).toEqual(["Same Name", "Same Name"]);
      expect(
        new Set(shared.map((entry: { username: string }) => entry.username))
          .size,
      ).toBe(2);

      const cleared = await apiAs("user", "PATCH", "/api/auth/profile", {
        display_name: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body.display_name).toBeNull();
    } finally {
      await apiAs("user", "PATCH", "/api/auth/profile", {
        display_name: original.user,
      });
      await apiAs("admin", "PATCH", "/api/auth/profile", {
        display_name: original.admin,
      });
    }
  });
});

test.describe("usernames", () => {
  test("concurrent claims to one name: exactly one succeeds", async ({
    apiAs,
  }) => {
    const name = `race${Date.now() % 100000}`;
    try {
      const results = await Promise.all(
        (["user", "admin"] as const).map((role) =>
          apiAs(role, "PATCH", "/api/auth/profile", { username: name }),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      const loser = results.find((result) => result.status === 409);
      expect(loser?.body.detail.code).toBe("USERNAME_TAKEN");
    } finally {
      for (const role of ["user", "admin"] as const) {
        await apiAs(role, "PATCH", "/api/auth/profile", {
          username: fixtureUsername(role),
        });
      }
    }
  });

  test("the owner can change their username", async ({ apiAs }) => {
    try {
      const changed = await apiAs("user", "PATCH", "/api/auth/profile", {
        username: "renameduser",
      });
      expect(changed.status).toBe(200);
      expect(changed.body.username).toBe("renameduser");
      const publicRow = await apiRoleClient()
        .from("profiles")
        .select("username")
        .eq("id", ROLE_IDS.user)
        .single();
      expect(publicRow.data?.username).toBe("renameduser");
    } finally {
      await apiAs("user", "PATCH", "/api/auth/profile", {
        username: fixtureUsername("user"),
      });
    }
  });
});

test("the owner sees their own Andrew ID locked and marked Private", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/profile");
  const identity = page.getByRole("region", { name: "Account details" });
  const definitions = identity.getByRole("definition");
  await expect(identity.getByRole("term")).toHaveText([
    /Username/,
    /Andrew ID/,
  ]);
  await expect(definitions.nth(0)).toContainText(fixtureUsername("user"));
  await expect(definitions.nth(1)).toContainText("test-user");
  await expect(definitions.nth(1)).toContainText("Private");

  await page.goto("/profile/edit");
  const field = page.getByRole("textbox", { name: "Andrew ID" });
  await expect(field).toHaveValue("test-user");
  await expect(field).not.toBeEditable();
  await expect(field).toHaveAttribute("aria-readonly", "true");
  await expect(field).toHaveAccessibleDescription(
    "Private: hidden from other users",
  );
  // The field takes no focus or text cursor, by mouse or keyboard, and its
  // lock replaces a visible "Private" label.
  await expect(field).toBeDisabled();
  await field.click({ force: true });
  await expect(field).not.toBeFocused();
  await page.getByRole("textbox", { name: "Display Name" }).focus();
  await page.keyboard.press("Tab");
  await expect(field).not.toBeFocused();
  await page.keyboard.type("x");
  await expect(field).toHaveValue("test-user");
  const box = field.locator("..");
  await expect(box.locator("svg.lucide-lock")).toBeVisible();
  // "Private" is left only to screen readers, as the field's description.
  await expect(box.getByText(/Private/)).toHaveCount(1);
  await expect(box.getByText(/Private/)).toHaveClass("sr-only");
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test("admins keep their existing Andrew ID lookups", async ({
  apiAs,
  seedMarket,
}) => {
  const search = await apiAs(
    "super_admin",
    "GET",
    "/api/admin/users?q=test-user",
  );
  expect(search.status).toBe(200);
  expect((search.body as { users: unknown[] }).users).toEqual(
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

test.describe("first sign-in", () => {
  test("a new user confirms the suggested username, then reaches their deep link", async ({
    page,
    context,
    baseURL,
    seedMarket,
  }) => {
    const market = await seedMarket({ status: "open", creatorRole: "admin" });
    await withNewUser(async ({ id, email }) => {
      const before = await apiRoleClient()
        .from("profiles")
        .select("username, display_name")
        .eq("id", id)
        .single();
      const suggestion = before.data?.username as string;
      expect(suggestion).toMatch(/^user[0-9]+$/);
      expect(before.data?.display_name).toBeNull();

      const { cookies } = await signInEmailSession(email);
      await context.addCookies(
        cookies.map((cookie) => ({
          ...cookie,
          url: baseURL as string,
          sameSite: "Lax" as const,
        })),
      );
      await page.goto(`/markets/${market.slug}`);
      const heading = page.getByRole("heading", {
        name: "Choose your username",
      });
      await expect(heading).toBeVisible();
      const username = page.getByRole("textbox", { name: "Username" });
      await expect(username).toHaveValue(suggestion);
      await expect(
        page.getByRole("textbox", { name: "Display Name" }),
      ).toHaveValue("");
      await expect(
        page.getByRole("heading", { name: market.title }),
      ).toHaveCount(0);

      // Leaving before confirming resumes the step.
      await page.reload();
      await expect(heading).toBeVisible();

      const cont = page.getByRole("button", { name: "Continue" });
      // Typing in capitals gives the lowercase name that is saved.
      await username.fill("CaseyG");
      await expect(username).toHaveValue("caseyg");
      // Spaces and punctuation are never entered.
      await username.fill("casey g.");
      await expect(username).toHaveValue("caseyg");
      await username.fill("ab");
      await cont.click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "Your username must be at least 3 characters",
      );
      await expect(username).toHaveValue("ab");
      // A name someone else holds is refused at save time; the form stays.
      await username.fill(fixtureUsername("admin"));
      await cont.click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "That username is taken. Choose another.",
      );
      await expect(username).toHaveValue(fixtureUsername("admin"));
      // So is a name with profanity or a slur in it (#191); setup stays open.
      await username.fill("caseyb0llocks");
      await cont.click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        "Choose a different username. Usernames can't contain profanity or slurs.",
      );
      await expect(username).toHaveValue("caseyb0llocks");
      await page.reload();
      await expect(heading).toBeVisible();
      await expect(username).toHaveValue(suggestion);

      // Accepting the suggestion counts as choosing; the name stays blank.
      await username.fill(suggestion);
      await cont.click();
      await expect(
        page.getByRole("heading", { name: market.title }),
      ).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/markets/${market.slug}$`));
      const after = await apiRoleClient()
        .from("profiles")
        .select("username, display_name")
        .eq("id", id)
        .single();
      expect(after.data).toEqual({ username: suggestion, display_name: null });

      // Returning later goes straight to the page.
      await page.reload();
      await expect(
        page.getByRole("heading", { name: market.title }),
      ).toBeVisible();
      await expect(heading).toHaveCount(0);
    });
  });

  test("a new user can choose their own username", async ({
    page,
    context,
    baseURL,
  }) => {
    await withNewUser(async ({ id, email }) => {
      const { cookies } = await signInEmailSession(email);
      await context.addCookies(
        cookies.map((cookie) => ({
          ...cookie,
          url: baseURL as string,
          sameSite: "Lax" as const,
        })),
      );
      await page.goto("/portfolio");
      const custom = `casey${Date.now() % 100000}`;
      await page.getByRole("textbox", { name: "Username" }).fill(custom);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(
        page.getByRole("heading", { name: "Portfolio" }),
      ).toBeVisible();
      const row = await apiRoleClient()
        .from("profiles")
        .select("username, display_name")
        .eq("id", id)
        .single();
      expect(row.data).toEqual({ username: custom, display_name: null });
    });
  });

  // A display name with profanity or a slur in it (#194) is refused on its
  // field; setup stays open with both typed values until a valid retry.
  test("a new user's display name is refused on its field until a valid retry", async ({
    page,
    context,
    baseURL,
  }) => {
    await withNewUser(async ({ id, email }) => {
      const { cookies } = await signInEmailSession(email);
      await context.addCookies(
        cookies.map((cookie) => ({
          ...cookie,
          url: baseURL as string,
          sameSite: "Lax" as const,
        })),
      );
      await page.goto("/portfolio");
      const heading = page.getByRole("heading", {
        name: "Choose your username",
      });
      await expect(heading).toBeVisible();
      const username = page.getByRole("textbox", { name: "Username" });
      const displayName = page.getByRole("textbox", { name: "Display Name" });
      const custom = `casey${Date.now() % 100000}`;
      await username.fill(custom);
      await displayName.fill("Casey B-0-l-l-o-c-k-s");
      await page.getByRole("button", { name: "Continue" }).click();
      const alert = page.getByRole("main").getByRole("alert");
      await expect(alert).toHaveText(
        "Choose a different display name. Display names can't contain profanity or slurs.",
      );
      await expect(displayName).toHaveAttribute("aria-invalid", "true");
      await expect(displayName).toHaveAccessibleDescription(
        /Choose a different display name/,
      );
      await expect(username).not.toHaveAttribute("aria-invalid");
      await expect(username).toHaveValue(custom);
      await expect(displayName).toHaveValue("Casey B-0-l-l-o-c-k-s");
      await expect(heading).toBeVisible();
      const before = await apiRoleClient()
        .from("profiles")
        .select("username, display_name")
        .eq("id", id)
        .single();
      expect(before.data?.username).not.toBe(custom);
      expect(before.data?.display_name).toBeNull();

      await displayName.fill("Casey G.");
      await expect(alert).toHaveCount(0);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(
        page.getByRole("heading", { name: "Portfolio" }),
      ).toBeVisible();
      const after = await apiRoleClient()
        .from("profiles")
        .select("username, display_name")
        .eq("id", id)
        .single();
      expect(after.data).toEqual({
        username: custom,
        display_name: "Casey G.",
      });
    });
  });

  test("users who finished setup follow a deep link directly", async ({
    page,
    signInAs,
    seedMarket,
  }) => {
    const market = await seedMarket({ status: "open", creatorRole: "admin" });
    await signInAs("user");
    await page.goto(`/markets/${market.slug}`);
    await expect(
      page.getByRole("heading", { name: market.title }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Choose your username" }),
    ).toHaveCount(0);
  });
});

test.describe("the sign-in page", () => {
  for (const [label, size] of [
    ["mobile", { width: 390, height: 844 }],
    ["desktop", { width: 1280, height: 800 }],
  ] as const) {
    test(`says the Andrew ID is hidden before sign-in on ${label}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/sign-in?next=%2Fleaderboard");
      const button = page.getByRole("button", { name: "Continue with Google" });
      await expect(button).toBeVisible();
      await expect(button).toHaveAccessibleDescription(
        "Your Andrew ID is hidden from other users.",
      );
      const note = page.getByText(
        "Your Andrew ID is hidden from other users.",
        {
          exact: true,
        },
      );
      await expect(note).toBeInViewport();
      // A plain line with its lock icon, not a shaded box.
      await expect(note.locator("svg")).toHaveAttribute("aria-hidden", "true");
      await expect(note).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      // It follows the email sentence and comes before the policy links.
      const lines = await page
        .getByText("Pheme uses your @andrew.cmu.edu email")
        .locator("xpath=following-sibling::p")
        .allInnerTexts();
      expect(lines).toEqual([
        "Your Andrew ID is hidden from other users.",
        "Read the privacy policy and terms of service",
      ]);
    });
  }
});
