import {
  expect,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";

export async function captureSignedInPage(
  page: Page,
  response: Response | null,
  path: string,
  heading: Locator,
) {
  expect(response?.status(), `${path} answered`).toBe(200);
  const account = page.getByRole("button", { name: "Account menu" });
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(heading).toBeVisible();
  await expect(account).toBeVisible();

  const headingElement = await heading.elementHandle();
  try {
    const accountElement = await account.elementHandle();
    try {
      // Validate the same document and elements whose markup gets scanned.
      const snapshot = await page.evaluate(
        ({ heading, account }) => ({
          path: location.pathname,
          signedIn: [heading, account].every(
            (element) =>
              element.ownerDocument === document &&
              element.isConnected &&
              element.checkVisibility({ visibilityProperty: true }),
          ),
          html: document.documentElement.outerHTML,
        }),
        { heading: headingElement, account: accountElement },
      );
      expect(snapshot.path).toBe(path);
      expect(snapshot.signedIn, `${path} was signed in at capture`).toBe(true);
      return snapshot.html;
    } finally {
      await accountElement.dispose();
    }
  } finally {
    await headingElement.dispose();
  }
}
