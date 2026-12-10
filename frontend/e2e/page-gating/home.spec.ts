import { expect, test } from "../fixtures";
import { describePage } from "./matrix";

describePage("/");

test("home shows a featured market and capped open and pending sections", async ({
  page,
  seedMarket,
}) => {
  await Promise.all(
    Array.from({ length: 7 }, (_, i) =>
      seedMarket({
        status: "open",
        title: `Home open market ${i + 1}`,
      }),
    ),
  );
  await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      seedMarket({
        status: "pending_resolution",
        title: `Home pending market ${i + 1}`,
      }),
    ),
  );
  const resolved = await seedMarket({
    status: "resolved",
    title: "Home resolved market should be hidden",
  });

  await page.goto("/");

  // The visit streak is private: guests never see one.
  await expect(
    page.getByRole("img", { name: /-day visit streak$/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: /Markets/ }),
  ).toHaveCount(0);
  await expect(page.getByTestId("category-filter")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Hot Market" })).toBeVisible();
  const featured = page.getByRole("region", { name: "Hot Market" });
  await expect(featured.getByText("Yes", { exact: true })).toBeVisible();
  await expect(featured.getByText("No", { exact: true })).toBeVisible();
  await expect(
    featured.getByRole("link", { name: "View market" }),
  ).toHaveAttribute("href", /^\/markets\/[^/]+$/);
  // Seeded markets have no bets, so the chart slot explains what it needs.
  await expect(
    featured.getByText("Chart appears after 3 predictions"),
  ).toBeVisible();
  // Seven open markets: one is the hot market and the grid shows the next six.
  await expect(page.getByTestId("home-open-market-card")).toHaveCount(6);
  await expect(page.getByTestId("home-pending-market-card")).toHaveCount(3);
  await expect(
    page
      .getByRole("region", { name: "Pending Resolution" })
      .getByRole("link", { name: /All resolutions/ }),
  ).toHaveAttribute("href", "/resolutions");
  await expect(page.getByText(resolved.title)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Closed Markets" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Resolved Markets" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Browse all markets", exact: true }),
  ).toHaveAttribute("href", "/markets");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    featured.getByRole("link", { name: "View market" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Pending Resolution" }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});

test("markets route retains full browsing and category filtering", async ({
  page,
  seedMarket,
}) => {
  const open = await seedMarket({
    status: "open",
    categories: ["Buggy", "Clubs"],
    title: "Markets route open test market",
  });
  await seedMarket({ status: "pending_resolution" });
  await seedMarket({
    status: "resolved",
    title: "Markets route resolved test market",
  });

  await page.goto("/markets");

  await expect(
    page.getByRole("heading", { level: 1, name: "Markets" }),
  ).toBeVisible();
  await expect(page.getByTestId("category-filter")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Open Markets/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Markets Pending Resolution/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Closed Markets/ }),
  ).toBeVisible();
  await expect(
    page.getByText("Markets route resolved test market"),
  ).toBeVisible();

  // Markets tagged "All" do not add a second "All" filter button.
  await expect(
    page.getByRole("button", { name: "All", exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Clubs" }).click();
  await expect(page.getByText(open.title).first()).toBeVisible();
  await expect(
    page.getByText("Markets route resolved test market"),
  ).toHaveCount(0);
});

test("signed-in users see the home dashboard and browse link", async ({
  page,
  signInAs,
}) => {
  await signInAs("user");
  await page.goto("/");

  // The navbar's streak pill carries the private visit streak.
  const navbar = page.getByRole("banner");
  const streak = navbar.getByRole("img", {
    name: /^[1-9]\d*-day visit streak$/,
  });
  await expect(streak).toBeAttached();
  // It shares the height and corner radius of the neighboring navbar controls.
  const coin = await navbar
    .getByRole("link", { name: /^Coin balance:/ })
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return { height: style.height, radius: style.borderRadius };
    });
  await expect(streak).toHaveCSS("height", coin.height);
  await expect(streak).toHaveCSS("border-radius", coin.radius);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "What's happening at CMU?",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Browse all markets", exact: true }),
  ).toHaveAttribute("href", "/markets");
});
