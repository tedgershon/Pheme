import { expect, test } from "../fixtures";
import { fillToSettings } from "../support/market-wizard";

test("creators can select several market categories and clear the selection", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/markets/create");
  await fillToSettings(page);
  const picker = page.getByRole("group", { name: "Categories" });
  const all = picker.getByRole("button", { name: "All", exact: true });
  // All is on until a topic is picked, and never sits beside one.
  await expect(picker.getByRole("button")).toHaveCount(9);
  await expect(all).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Buggy", "Carnival"]) {
    await picker.getByRole("button", { name, exact: true }).click();
    await expect(
      picker.getByRole("button", { name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  await expect(all).toHaveAttribute("aria-pressed", "false");
  for (const name of ["Buggy", "Carnival"]) {
    await picker.getByRole("button", { name, exact: true }).click();
  }
  await expect(all).toHaveAttribute("aria-pressed", "true");
});

test("a reviewer can clear every topic on approval", async ({
  page,
  seedMarket,
  signInAs,
  apiAs,
}) => {
  const market = await seedMarket({
    status: "pending_review",
    categories: ["Greek Life", "Dining"],
  });
  await signInAs("admin");
  await page.goto(`/admin/review?marketId=${market.id}`);
  const picker = page.getByRole("group", { name: "Categories" });
  for (const name of ["Greek Life", "Dining"]) {
    const chip = picker.getByRole("button", { name, exact: true });
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await chip.click();
  }
  await expect(
    picker.getByRole("button", { name: "All", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Approve Market", exact: true })
    .click();
  await expect
    .poll(async () => {
      const result = await apiAs("admin", "GET", `/api/markets/${market.id}`);
      return [result.body.status, result.body.categories];
    })
    .toEqual(["open", ["All"]]);
});
