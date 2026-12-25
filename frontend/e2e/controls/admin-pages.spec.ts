// AUTHZ_MATRIX.md §6c: controls on the admin pages. `user` cells are n/a
// because the proxy redirects (covered by page-gating/admin.spec.ts); the
// admin-vs-super_admin differences and per-market conditions are checked here.
// Nothing is clicked that would change data.

import type { Page } from "@playwright/test";
import { ROLE_IDS } from "../support/local-stack";
import {
  openResolveCard,
  resolveCard,
  resolveToggle,
} from "../support/resolve-queue";
import { expect, test } from "./market-states";
import { describeControl, expectCell } from "./matrix";

const dashboardLinks = (page: Page) =>
  page.getByRole("main").locator('a[href^="/admin/"]');

function linkCases(title: string, href: string, superAdminOnly = false) {
  for (const role of ["admin", "super_admin"] as const) {
    const cell = superAdminOnly && role === "admin" ? "hidden" : "visible";
    test(`${role} → ${cell}`, async ({ page, signInAs }) => {
      await signInAs(role);
      await page.goto("/admin");
      await expect(
        page.getByRole("heading", { level: 1, name: "Admin Dashboard" }),
      ).toBeVisible();
      await expect(dashboardLinks(page)).toHaveCount(role === "admin" ? 4 : 5);
      await expectCell(
        cell,
        page.getByRole("main").locator(`a[href="${href}"]`, { hasText: title }),
      );
    });
  }
}

describeControl(
  "6c",
  '/admin market queue links "Review proposals", "Resolve markets", "Creator follow-up" and "Monitor disputes"',
  () => {
    for (const [title, href] of [
      ["Review proposals", "/admin/review"],
      ["Resolve markets", "/admin/resolve"],
      ["Creator follow-up", "/admin/creator-follow-up"],
      ["Monitor disputes", "/admin/disputes?status=disputed"],
    ] as const) {
      test.describe(title, () => linkCases(title, href));
    }
  },
);

test("dispute filters preserve other parameters and return to page one", async ({
  page,
  signInAs,
  marketIn,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  for (let i = 0; i < 11; i++) {
    await marketIn("disputed", { disputer: "user" });
  }
  await signInAs("admin");
  await page.goto("/admin/disputes?source=dashboard");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Next" }).click();
  await expect(main.getByText(/^Page 2 of /)).toBeVisible();
  await expect(main.getByRole("button", { name: "Previous" })).toBeEnabled();

  await main.getByRole("button", { name: "Voting" }).click();
  await expect(page).toHaveURL(
    "/admin/disputes?source=dashboard&status=disputed",
  );
  await expect(main.getByText(/^Page 1 of /)).toBeVisible();

  await main.getByRole("button", { name: "All", exact: true }).click();
  await expect(page).toHaveURL("/admin/disputes?source=dashboard");
});

describeControl("6c", '/admin Users panel button "Manage User Roles"', () => {
  linkCases("Manage User Roles", "/admin/users", true);
});

/** Opens /admin/review with the market's row expanded (pending rows only). */
async function openReview(page: Page, marketId: string, title: string) {
  await page.goto(`/admin/review?marketId=${marketId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Approve New Markets" }),
  ).toBeVisible();
  await expect(page.locator(`#review-market-${marketId}`)).toContainText(title);
  return page.locator(`#review-market-${marketId}`);
}

/** Review-button cells: visible on pending rows, absent on approved ones. */
function reviewButtonCases(control: "Approve Market" | "Deny Market") {
  for (const role of ["admin", "super_admin"] as const) {
    test(`${role} on pending_review market → visible`, async ({
      page,
      signInAs,
      seedMarket,
    }) => {
      const market = await seedMarket({
        status: "pending_review",
        creatorRole: "user",
      });
      await signInAs(role);
      const row = await openReview(page, market.id, market.title);
      await expectCell("visible", row.getByRole("button", { name: control }));
    });
  }

  test("admin on approved market → hidden", async ({
    page,
    signInAs,
    seedMarket,
  }) => {
    const market = await seedMarket({
      status: "open",
      creatorRole: "user",
      reviewed_by: ROLE_IDS.super_admin,
      review_date: new Date().toISOString(),
    });
    await signInAs("admin");
    await page.goto("/admin/review");
    const row = page.locator(`#review-market-${market.id}`);
    // Clicks before hydration are lost; open the Approved list and the row.
    await expect(async () => {
      if (!(await row.isVisible())) {
        await page.getByRole("button", { name: /^Approved/ }).click();
      }
      await row.getByRole("button", { name: market.title }).click();
      await expect(row.getByText("Resolution Criteria")).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    await expectCell("hidden", row.getByRole("button", { name: control }));
  });
}

describeControl("6c", "Approve Market button (/admin/review)", () => {
  reviewButtonCases("Approve Market");
});

describeControl("6c", "Deny Market button (/admin/review)", () => {
  reviewButtonCases("Deny Market");
});

describeControl(
  "6c",
  "Resolve as YES / NO / AMBIGUOUS buttons (/admin/resolve)",
  () => {
    const outcomeButtons = (page: Page, marketId: string) => {
      const card = resolveCard(page, marketId);
      return {
        card,
        yes: card.getByRole("button", { name: "Resolve YES" }),
        no: card.getByRole("button", { name: "Resolve NO" }),
        ambiguous: card.getByRole("button", { name: /^Ambiguous/ }),
      };
    };

    async function openQueue(page: Page) {
      await page.goto("/admin/resolve");
      await expect(
        page.getByRole("heading", { level: 1, name: "Resolve Markets" }),
      ).toBeVisible();
    }

    for (const role of ["admin", "super_admin"] as const) {
      test(`${role} on binary admin_review market → YES, NO and AMBIGUOUS visible`, async ({
        page,
        signInAs,
        marketIn,
      }) => {
        const market = await marketIn("admin_review", { creator: "user" });
        await signInAs(role);
        await openQueue(page);
        await openResolveCard(page, market.id, market.title);
        const { card, yes, no, ambiguous } = outcomeButtons(page, market.id);
        await expect(card).toContainText(market.title);
        await expectCell("visible", yes, no, ambiguous);
      });
    }

    test("admin on multichoice admin_review market → AMBIGUOUS only", async ({
      page,
      signInAs,
      marketIn,
    }) => {
      const market = await marketIn("admin_review", {
        creator: "user",
        multichoice: true,
      });
      await signInAs("admin");
      await openQueue(page);
      await openResolveCard(page, market.id, market.title);
      const { card, yes, no, ambiguous } = outcomeButtons(page, market.id);
      await expect(card).toContainText(
        "Option-based settlement is not available yet",
      );
      await expectCell("visible", ambiguous);
      await expectCell("hidden", yes, no);
    });

    for (const role of ["admin", "super_admin"] as const) {
      test(`${role}+creator on own admin_review market → hidden`, async ({
        page,
        signInAs,
        marketIn,
        apiAs,
      }) => {
        const market = await marketIn("admin_review", { creator: role });
        await signInAs(role);
        await openQueue(page);
        await openResolveCard(page, market.id, market.title);
        const { card, yes, no, ambiguous } = outcomeButtons(page, market.id);
        await expect(card).toContainText(
          "You created this market, so another admin must resolve it.",
        );
        await expectCell("hidden", yes, no, ambiguous);
        // §6d: the creator restriction holds at the API as well.
        const result = await apiAs(
          role,
          "POST",
          `/api/admin/markets/${market.id}/resolve`,
          { outcome: "AMBIGUOUS" },
        );
        expect(result.status).toBe(403);
      });
    }

    test("admin with two queued markets → collapsed by default; one row open at a time", async ({
      page,
      signInAs,
      marketIn,
    }) => {
      const first = await marketIn("admin_review", { creator: "user" });
      const second = await marketIn("admin_review", { creator: "user" });
      await signInAs("admin");
      await openQueue(page);

      const a = outcomeButtons(page, first.id);
      const b = outcomeButtons(page, second.id);
      const toggleA = resolveToggle(page, first.id, first.title);
      const toggleB = resolveToggle(page, second.id, second.title);

      // Each row shows its title and escalation reason, and nothing else.
      await expect(toggleA).toHaveAttribute("aria-expanded", "false");
      await expect(toggleB).toHaveAttribute("aria-expanded", "false");
      await expect(a.card).toContainText("Community vote inconclusive");
      await expect(b.card).toContainText("Community vote inconclusive");
      await expect(a.card.getByText("Resolution criteria")).toBeHidden();
      await expectCell("hidden", a.yes, a.no, a.ambiguous);
      await expectCell("hidden", b.yes, b.no, b.ambiguous);

      // Opening, switching and closing rows never submits a resolution.
      let resolveCalls = 0;
      page.on("request", (request) => {
        if (request.url().includes("/resolve")) resolveCalls += 1;
      });

      await openResolveCard(page, first.id, first.title);
      await expectCell("visible", a.yes, a.no, a.ambiguous);
      await expectCell("hidden", b.yes, b.no, b.ambiguous);

      await toggleB.click();
      await expect(toggleB).toHaveAttribute("aria-expanded", "true");
      await expect(toggleA).toHaveAttribute("aria-expanded", "false");
      await expectCell("hidden", a.yes, a.no, a.ambiguous);
      await expectCell("visible", b.yes, b.no, b.ambiguous);

      // Selecting the open row collapses it. The keyboard works as well.
      await toggleB.focus();
      await page.keyboard.press("Enter");
      await expect(toggleB).toHaveAttribute("aria-expanded", "false");
      await expectCell("hidden", b.yes, b.no, b.ambiguous);
      await page.keyboard.press("Space");
      await expect(toggleB).toHaveAttribute("aria-expanded", "true");

      expect(resolveCalls).toBe(0);
    });

    test("admin on /admin/resolve#resolve-<id> → that market opens once the queue loads", async ({
      page,
      signInAs,
      marketIn,
    }) => {
      const first = await marketIn("admin_review", { creator: "user" });
      const second = await marketIn("admin_review", { creator: "user" });
      await signInAs("admin");
      await page.goto(`/admin/resolve#resolve-${second.id}`);
      await expect(
        resolveToggle(page, second.id, second.title),
      ).toHaveAttribute("aria-expanded", "true");
      await expect(resolveToggle(page, first.id, first.title)).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      const b = outcomeButtons(page, second.id);
      await expectCell("visible", b.yes, b.no, b.ambiguous);

      await page.evaluate((id) => {
        window.location.hash = `resolve-${id}`;
      }, first.id);
      await expect(resolveToggle(page, first.id, first.title)).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    });

    test("admin confirms in the open row → Cancel resolves nothing, Confirm settles only that market", async ({
      page,
      signInAs,
      marketIn,
    }) => {
      const first = await marketIn("admin_review", { creator: "user" });
      const second = await marketIn("admin_review", { creator: "user" });
      await signInAs("admin");
      await openQueue(page);

      const requests: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().includes("/resolve")) {
          requests.push(request.url());
        }
      });

      const card = await openResolveCard(page, first.id, first.title);
      await card.getByRole("button", { name: "Resolve YES" }).click();
      await expect(card.getByText("Settle this market as YES?")).toBeVisible();
      await card.getByRole("button", { name: "Cancel" }).click();
      expect(requests).toHaveLength(0);

      await card.getByRole("button", { name: "Resolve YES" }).click();
      await card.getByRole("button", { name: "Confirm" }).click();
      await expect(
        page.getByText(`"${first.title}" resolved YES; payouts settled.`),
      ).toBeVisible();
      await expect(resolveCard(page, first.id)).toBeHidden();
      await expect(resolveCard(page, second.id)).toBeVisible();
      expect(requests).toHaveLength(1);
      expect(requests[0]).toContain(`/${first.id}/resolve`);
    });
  },
);

async function searchUsers(page: Page, query: string) {
  const input = page.getByPlaceholder("Search by Andrew ID...");
  // Typing before hydration is lost; retry until the search runs.
  await expect(async () => {
    await input.fill("");
    await input.fill(query);
    await page.getByRole("button", { name: "Search" }).click();
    // The full directory is already shown; wait for the filtered one.
    await expect(page.getByText(`matching “${query}”`)).toBeVisible({
      timeout: 2_000,
    });
  }).toPass();
}

const userRow = (page: Page, andrewId: string) =>
  page.getByRole("row").filter({
    has: page.getByRole("cell", { name: andrewId, exact: true }),
  });

describeControl("6c", "Search Users input (/admin/users)", () => {
  test("super_admin → visible", async ({ page, signInAs }) => {
    await signInAs("super_admin");
    await page.goto("/admin/users");
    await expect(
      page.getByRole("heading", { level: 1, name: "Manage User Roles" }),
    ).toBeVisible();
    await expectCell(
      "visible",
      page.getByPlaceholder("Search by Andrew ID..."),
    );
  });

  test("admin → hidden (page redirects)", async ({ page, signInAs, apiAs }) => {
    await signInAs("admin");
    await page.goto("/admin/users");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "What's happening at CMU?",
      }),
    ).toBeVisible();
    await expectCell("hidden", page.getByPlaceholder("Search by Andrew ID..."));
    // §7e: the directory API is super-admin only, with or without a query.
    for (const path of ["/api/admin/users", "/api/admin/users?q=test"]) {
      const result = await apiAs("admin", "GET", path);
      expect(result.status).toBe(403);
    }
  });
});

async function openUsersPage(page: Page) {
  await page.goto("/admin/users");
  await expect(
    page.getByRole("heading", { level: 1, name: "Manage User Roles" }),
  ).toBeVisible();
}

describeControl("6c", "Promote/Demote User (/admin/users)", () => {
  test("super_admin on a user row → Promote visible", async ({
    page,
    signInAs,
  }) => {
    await signInAs("super_admin");
    await openUsersPage(page);
    await searchUsers(page, "test-user");
    await expectCell(
      "visible",
      userRow(page, "test-user").getByRole("button", {
        name: "Promote to Admin",
      }),
    );
  });

  test("super_admin on an admin row → Demote visible", async ({
    page,
    signInAs,
  }) => {
    await signInAs("super_admin");
    await openUsersPage(page);
    await searchUsers(page, "test-admin");
    await expectCell(
      "visible",
      userRow(page, "test-admin").getByRole("button", {
        name: "Demote to User",
      }),
    );
  });

  test("super_admin on own row → hidden", async ({ page, signInAs, apiAs }) => {
    await signInAs("super_admin");
    await openUsersPage(page);
    await searchUsers(page, "test-super-admin");
    const row = userRow(page, "test-super-admin");
    await expect(row).toContainText("Super Admin");
    await expectCell(
      "hidden",
      row.getByRole("button", { name: /Promote|Demote/ }),
    );
    // §6d: the API refuses a self role change.
    const result = await apiAs(
      "super_admin",
      "PUT",
      `/api/admin/users/${ROLE_IDS.super_admin}/role`,
      { role: "user" },
    );
    expect(result.status).toBe(400);
  });

  test("admin → hidden; the role API is super-admin only", async ({
    apiAs,
  }) => {
    // The page itself redirects admins (see the search test above).
    const result = await apiAs(
      "admin",
      "PUT",
      `/api/admin/users/${ROLE_IDS.user}/role`,
      { role: "admin" },
    );
    expect(result.status).toBe(403);
  });
});

describeControl("6c", "Propose outcome (/admin/creator-follow-up)", () => {
  test("an admin proposes from creator follow-up and the creator can challenge it", async ({
    page,
    signInAs,
    seedMarket,
  }) => {
    const market = await seedMarket({
      status: "closed",
      creatorRole: "user",
      close_at: "2000-01-01T00:00:00Z",
    });
    const recent = await seedMarket({
      status: "closed",
      creatorRole: "user",
      close_at: new Date().toISOString(),
    });
    await signInAs("admin");
    await page.goto("/admin");
    await page.getByRole("link", { name: /^Creator follow-up/ }).click();
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: market.title }) });
    await row.getByRole("button", { name: "Propose outcome" }).click();
    await expect(page.getByRole("link", { name: recent.title })).toHaveCount(0);
    await row.getByRole("radio", { name: "YES" }).check();
    await row
      .getByRole("textbox", { name: "Evidence" })
      .fill("The final official score was 3–1.");
    await row.getByRole("button", { name: "Submit proposal" }).click();
    await expect(page.getByText(/The creator has been notified/)).toBeVisible();
    await expect(row).toHaveCount(0);
    await signInAs("user");
    await page.goto("/");
    await page.getByRole("button", { name: /^Notifications/ }).click();
    const notice = page
      .getByRole("link", { name: /An admin proposed a market outcome/ })
      .filter({ hasText: market.title });
    await expect(notice).toHaveAttribute("href", `/markets/${market.slug}`);
    await notice.click();
    await expect(
      page.getByText("The final official score was 3–1."),
    ).toBeVisible();
    await page
      .getByPlaceholder("Why are you disputing this outcome?")
      .fill("The score was corrected.");
    // Wait for the server: the text box holds the typed text too, so a text
    // match alone can pass before the dispute is saved. The test would then
    // end with the request in flight and race the fixture cleanup.
    const filed = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/markets/${market.id}/dispute`,
    );
    await page.getByRole("button", { name: "Submit Dispute" }).click();
    expect((await filed).status()).toBe(200);
    await expect(
      page.getByText("Dispute submitted. Voting is now open."),
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: "The score was corrected." }),
    ).toBeVisible();
  });
});
