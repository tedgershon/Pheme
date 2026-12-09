// Manage User Roles lists every account when it opens (#161): Andrew IDs A to Z
// ignoring case, more than one API batch's worth of filtering and no "load
// more". A partial Andrew ID filters the same list, Clear restores it, and a
// role change keeps the filter and order. Only super admins can list accounts.

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { FIXTURE_PASSWORD } from "../support/local-stack";
import { serviceClient } from "../support/supabase";

// A per-run token keeps these accounts apart from any others in the database.
const TOKEN = `dir${Date.now().toString(36)}`;
// Created in this (unsorted) order, with mixed-case spellings. The last one
// sorts after every other account, so the final row is checked as well.
const SEEDED = [
  `${TOKEN}-Kilo`,
  `${TOKEN}-alpha`,
  `${TOKEN}-ZULU`,
  `${TOKEN}-echo`,
  `${TOKEN}-Bravo`,
  `${TOKEN}-mike`,
  `${TOKEN}-Charlie`,
  `${TOKEN}-yankee`,
  `${TOKEN}-delta`,
  `${TOKEN}-Hotel`,
  `${TOKEN}-golf`,
  `${TOKEN}-india`,
  `${TOKEN}-bravo2`,
  `${TOKEN}-Juliet`,
  `${TOKEN}-lima`,
  `${TOKEN}-November`,
  `${TOKEN}-oscar`,
  `${TOKEN}-Papa`,
  `${TOKEN}-quebec`,
  `${TOKEN}-Romeo`,
  `${TOKEN}-sierra`,
  `${TOKEN}-Tango`,
  `${TOKEN}-uniform`,
  `${TOKEN}-Victor`,
  `zzzz-${TOKEN}-last`,
];
const seededIds: string[] = [];

/** The directory order: lowercase Andrew ID, then the stored spelling, by code point. */
function directoryOrder(andrewIds: string[]): string[] {
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...andrewIds].sort(
    (a, b) => cmp(a.toLowerCase(), b.toLowerCase()) || cmp(a, b),
  );
}

/** Every Andrew ID in the database, read with the service credential. */
async function allAndrewIds(): Promise<string[]> {
  const { data } = await serviceClient()
    .from("profiles")
    .select("andrew_id")
    .throwOnError();
  return (data ?? []).map((row) => row.andrew_id as string);
}

const andrewIdCells = (page: Page) =>
  page.getByRole("main").locator("tbody tr td:first-child");

const userRow = (page: Page, andrewId: string) =>
  page.getByRole("row").filter({
    has: page.getByRole("cell", { name: andrewId, exact: true }),
  });

test.beforeAll(async () => {
  const service = serviceClient();
  for (const andrewId of SEEDED) {
    const created = await service.auth.admin.createUser({
      email: `${andrewId.toLowerCase()}@andrew.cmu.edu`,
      password: FIXTURE_PASSWORD,
      email_confirm: true,
      user_metadata: { andrew_id: andrewId },
    });
    if (created.error || !created.data.user) {
      throw new Error(
        `Could not create ${andrewId}: ${created.error?.message}`,
      );
    }
    seededIds.push(created.data.user.id);
  }
});

test.afterAll(async () => {
  const service = serviceClient();
  for (const id of seededIds) {
    await service.from("transactions").delete().eq("user_id", id);
    await service.from("profiles").delete().eq("id", id);
    await service.auth.admin.deleteUser(id);
  }
});

test("opens on every account by Andrew ID, A to Z, through the last one", async ({
  page,
  signInAs,
}) => {
  const expected = directoryOrder(await allAndrewIds());
  expect(expected.length).toBeGreaterThan(20);
  expect(expected.at(-1)).toBe(`zzzz-${TOKEN}-last`);

  await signInAs("super_admin");
  await page.goto("/admin/users");

  await expect(page.getByText(`All ${expected.length} accounts`)).toBeVisible();
  await expect(page.getByPlaceholder("Search by Andrew ID...")).toHaveValue("");
  await expect(andrewIdCells(page)).toHaveText(expected);
  await expect(userRow(page, `zzzz-${TOKEN}-last`)).toBeVisible();
  for (const name of ["Andrew ID", "Display Name", "Role", "Actions"]) {
    await expect(page.getByRole("columnheader", { name })).toBeVisible();
  }

  // Users, admins and super admins are all listed with their actions.
  await expect(
    userRow(page, "test-user").getByRole("button", {
      name: "Promote to Admin",
    }),
  ).toBeVisible();
  await expect(
    userRow(page, "test-admin").getByRole("button", { name: "Demote to User" }),
  ).toBeVisible();
  await expect(userRow(page, "test-super-admin")).toContainText("Super Admin");
  await expect(
    userRow(page, "test-super-admin").getByRole("button"),
  ).toHaveCount(0);
});

test("filters by a partial Andrew ID, clears, and keeps the filter after a role change", async ({
  page,
  signInAs,
}) => {
  const everyone = directoryOrder(await allAndrewIds());
  const search = page.getByPlaceholder("Search by Andrew ID...");

  await signInAs("super_admin");
  await page.goto("/admin/users");
  await expect(page.getByText(`All ${everyone.length} accounts`)).toBeVisible();

  // Case is ignored and the stored spelling is shown, in the same order.
  const partial = `${TOKEN.toUpperCase()}-BRAV`;
  await search.fill(partial);
  await page.getByRole("button", { name: "Search" }).click();
  const bravos = [`${TOKEN}-Bravo`, `${TOKEN}-bravo2`];
  await expect(andrewIdCells(page)).toHaveText(bravos);
  await expect(
    page.getByText(`2 accounts matching “${partial}”`),
  ).toBeVisible();

  // Every seeded account matches the token, from A to Z.
  await search.fill(TOKEN);
  await search.press("Enter");
  await expect(andrewIdCells(page)).toHaveText(directoryOrder(SEEDED));

  // A promotion shows the new role on that row and keeps filter and order.
  await search.fill(partial);
  await search.press("Enter");
  await expect(andrewIdCells(page)).toHaveText(bravos);
  const row = userRow(page, `${TOKEN}-bravo2`);
  await row.getByRole("button", { name: "Promote to Admin" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Role updated to admin successfully.",
  );
  await expect(row.getByRole("cell").nth(3)).toHaveText(/admin/i);
  await expect(
    row.getByRole("button", { name: "Demote to User" }),
  ).toBeVisible();
  await expect(search).toHaveValue(partial);
  await expect(andrewIdCells(page)).toHaveText(bravos);

  // The demotion works the same way.
  await row.getByRole("button", { name: "Demote to User" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Role updated to user successfully.",
  );
  await expect(
    row.getByRole("button", { name: "Promote to Admin" }),
  ).toBeVisible();
  await expect(andrewIdCells(page)).toHaveText(bravos);

  // Clear restores the whole directory, as does searching for nothing.
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByText(`All ${everyone.length} accounts`)).toBeVisible();
  await expect(andrewIdCells(page)).toHaveText(everyone);

  await search.fill("no-account-has-this-id");
  await search.press("Enter");
  await expect(
    page.getByText("No user found with that Andrew ID."),
  ).toBeVisible();
  await search.fill("");
  await search.press("Enter");
  await expect(andrewIdCells(page)).toHaveText(everyone);
});

test("only super admins can list accounts without a query", async ({
  apiAs,
}) => {
  for (const [caller, status, code] of [
    ["anon", 401, "UNAUTHORIZED"],
    ["user", 403, "SUPER_ADMIN_REQUIRED"],
    ["admin", 403, "SUPER_ADMIN_REQUIRED"],
  ] as const) {
    const result = await apiAs(caller, "GET", "/api/admin/users");
    expect(result.status, caller).toBe(status);
    expect(result.body, caller).toMatchObject({ detail: { code } });
    expect(JSON.stringify(result.body), caller).not.toContain("andrew_id");
  }

  const result = await apiAs("super_admin", "GET", "/api/admin/users");
  expect(result.status).toBe(200);
  const body = result.body as {
    users: { andrew_id: string; role: string }[];
    next_cursor: string | null;
  };
  const listed = body.users.map((u) => u.andrew_id);
  expect(listed).toEqual(directoryOrder(listed));
  expect(listed).toEqual(expect.arrayContaining(SEEDED));
  expect(new Set(body.users.map((u) => u.role))).toEqual(
    new Set(["user", "admin", "super_admin"]),
  );
  expect(body.next_cursor).toBeNull();
});
