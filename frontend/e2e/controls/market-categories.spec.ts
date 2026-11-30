import { expect, test } from "../fixtures";

test("creators can select several market categories and clear the selection", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/markets/create");
  const picker = page.getByRole("button", { name: "Categories (optional)" });
  await picker.click();
  const choices = page.getByRole("dialog", { name: "Market categories" });
  await expect(choices.getByRole("checkbox")).toHaveCount(8);
  for (const name of ["Buggy", "Carnival"]) {
    await choices.getByRole("checkbox", { name, exact: true }).check();
  }
  await page.keyboard.press("Escape");
  await expect(picker).toHaveText("Buggy, Carnival");
  await picker.click();
  for (const name of ["Buggy", "Carnival"]) {
    await choices.getByRole("checkbox", { name, exact: true }).uncheck();
  }
  await page.keyboard.press("Escape");
  await expect(picker).toHaveText("Select categories");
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
  const picker = page.getByRole("button", { name: "Categories (optional)" });
  await expect(picker).toHaveText("Greek Life, Dining");
  await picker.click();
  for (const name of ["Greek Life", "Dining"]) {
    await page.getByRole("checkbox", { name, exact: true }).uncheck();
  }
  await page.keyboard.press("Escape");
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
