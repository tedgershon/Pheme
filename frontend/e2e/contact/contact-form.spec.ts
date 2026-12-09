// Public contact form (#167). A signed-out visitor's request is delivered to
// the stack's test mailbox, which stands in for the private inbox. The browser
// must never learn where a request goes: the recipient appears in no page,
// request or response.

import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import {
  CONTACT_TEST_INBOX,
  countMessages,
  deleteMessages,
  receivedMessage,
} from "../support/mailbox";

const REQUESTER = "e2e-requester@example.test";
const CONTACT = { method: "POST", path: "/api/contact" };

/** Everything the browser sends to or receives from the API. */
function recordTraffic(page: Page) {
  const seen: string[] = [];
  const api = process.env.E2E_API_URL as string;
  page.on("request", (request) => {
    if (!request.url().startsWith(api)) return;
    seen.push(request.url(), JSON.stringify(request.headers()));
    seen.push(request.postData() ?? "");
  });
  page.on("response", async (response) => {
    if (!response.url().startsWith(api)) return;
    seen.push(JSON.stringify(response.headers()));
    seen.push(await response.text().catch(() => ""));
  });
  return seen;
}

function form(page: Page) {
  return page.getByRole("form", { name: "Contact form" });
}

async function fillRequest(
  page: Page,
  { type, message }: { type: string; message: string },
) {
  await page.getByLabel("Your email address").fill(REQUESTER);
  await page.getByRole("radio", { name: new RegExp(`^${type}`) }).check();
  await page.getByLabel("Message", { exact: true }).fill(message);
}

async function send(page: Page) {
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === CONTACT.method &&
      new URL(r.url()).pathname === CONTACT.path,
  );
  await page.getByRole("button", { name: "Send request" }).click();
  return response;
}

const CASES = [
  ["Support", "Pheme support request", "Request type: Support"],
  ["Privacy", "Pheme privacy request", "Request type: Privacy"],
  [
    "Account deletion",
    "Pheme account deletion request",
    "Request type: Account deletion",
  ],
] as const;

for (const [type, subject, typeLine] of CASES) {
  test(`a signed-out ${type.toLowerCase()} request reaches the inbox`, async ({
    page,
  }) => {
    const token = `e2e-contact-${randomUUID()}`;
    const traffic = recordTraffic(page);
    await page.goto("/contact");
    await expect(
      page.getByRole("heading", { level: 1, name: "Contact Pheme" }),
    ).toBeVisible();

    await fillRequest(page, { type, message: `Hello from ${token}` });
    const response = await send(page);
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ status: "received" });

    const confirmation = page.getByRole("region", { name: "Request sent" });
    await expect(
      confirmation.getByRole("heading", { name: "Request sent" }),
    ).toBeFocused();
    await expect(confirmation).toContainText(`We’ll reply to ${REQUESTER}.`);

    const message = await receivedMessage(token);
    try {
      expect(message.Subject).toBe(subject);
      expect(message.To.map((to) => to.Address)).toEqual([CONTACT_TEST_INBOX]);
      expect(message.ReplyTo.map((to) => to.Address)).toEqual([REQUESTER]);
      expect(message.From.Address).toBe("contact-form@example.test");
      expect(message.Text).toContain(typeLine);
      expect(message.Text).toContain(`Hello from ${token}`);
      // Only one message: the requester is sent nothing.
      expect(await countMessages(token)).toBe(1);
    } finally {
      await deleteMessages([message.ID]);
    }

    expect(await page.content()).not.toContain(CONTACT_TEST_INBOX);
    for (const entry of traffic)
      expect(entry).not.toContain(CONTACT_TEST_INBOX);
  });
}

test("account deletion explains the ownership check", async ({ page }) => {
  await page.goto("/contact");
  const note = page.getByText("we’ll confirm that you own the account");
  await expect(note).toHaveCount(0);
  const deletion = page.getByRole("radio", { name: /^Account deletion/ });
  await deletion.check();
  await expect(note).toBeVisible();
  await expect(deletion).toHaveAccessibleDescription(
    /we’ll confirm that you own the account/,
  );
  await page.getByRole("radio", { name: /^Support/ }).check();
  await expect(note).toHaveCount(0);
});

test("missing or malformed fields are flagged before sending", async ({
  page,
}) => {
  let sent = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === CONTACT.path) sent += 1;
  });
  await page.goto("/contact");
  const email = page.getByLabel("Your email address");
  const message = page.getByLabel("Message", { exact: true });

  await expect(async () => {
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Enter your email address.")).toBeVisible({
      timeout: 1_000,
    });
  }).toPass();
  await expect(page.getByText("Enter a message.")).toBeVisible();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(message).toHaveAttribute("aria-invalid", "true");

  await email.fill("not an address");
  await message.fill("Hello");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(email).toHaveAccessibleDescription(
    /Enter a valid email address\./,
  );
  expect(sent).toBe(0);
});

test("a failed delivery keeps the request so it can be sent again", async ({
  page,
}) => {
  const token = `e2e-contact-${randomUUID()}`;
  const traffic = recordTraffic(page);
  // The test mailbox accepts every message, so the first attempt gets the
  // backend's delivery-failure answer (backend/tests/test_contact.py produces
  // it from real SMTP failures); the retry goes to the real backend.
  let failures = 0;
  await page.route(`${process.env.E2E_API_URL}${CONTACT.path}`, (route) => {
    if (route.request().method() !== "POST" || failures > 0) {
      return route.fallback();
    }
    failures += 1;
    return route.fulfill({
      status: 503,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        detail: {
          code: "CONTACT_DELIVERY_FAILED",
          message: "We couldn't send your request. Try again in a few minutes.",
        },
      }),
    });
  });

  await page.goto("/contact");
  await fillRequest(page, { type: "Privacy", message: `Retry ${token}` });
  expect((await send(page)).status()).toBe(503);
  await expect(form(page).getByRole("alert")).toHaveText(
    "We couldn't send your request. Try again in a few minutes.",
  );
  await expect(page.getByLabel("Your email address")).toHaveValue(REQUESTER);
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    `Retry ${token}`,
  );
  await expect(page.getByRole("radio", { name: /^Privacy/ })).toBeChecked();

  expect((await send(page)).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Request sent" }),
  ).toBeVisible();
  const message = await receivedMessage(token);
  await deleteMessages([message.ID]);
  expect(await page.content()).not.toContain(CONTACT_TEST_INBOX);
  for (const entry of traffic) expect(entry).not.toContain(CONTACT_TEST_INBOX);
});

test("an automated submission is answered but not delivered", async ({
  page,
}) => {
  const token = `e2e-contact-${randomUUID()}`;
  await page.goto("/contact");
  await fillRequest(page, { type: "Support", message: `Bot ${token}` });
  // The honeypot is off screen and out of the tab order and accessibility tree.
  const honeypot = page.locator('input[name="website"]');
  await expect(honeypot).toHaveAttribute("tabindex", "-1");
  await honeypot.fill("https://spam.example");
  expect((await send(page)).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Request sent" }),
  ).toBeVisible();
  // A delivered message appears within a second or two; give it longer.
  await page.waitForTimeout(3_000);
  expect(await countMessages(token)).toBe(0);
});

test("the contact form fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/contact");
  await expect(form(page)).toBeVisible();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
