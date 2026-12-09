// Contact form errors (#167): CONTACT_DELIVERY_FAILED, RATE_LIMITED and a
// request-schema VALIDATION_FAILED, each shown inline with role="alert".

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import {
  actAndAwaitResponse,
  changeRequest,
  expectSafeMessage,
  mockApi,
} from "./helpers";

const CONTACT = { method: "POST", path: "/api/contact" };

async function submit(page: Page) {
  await page.goto("/contact");
  await page
    .getByLabel("Your email address")
    .fill("e2e-requester@example.test");
  await page
    .getByRole("textbox", { name: /^Message/ })
    .fill("Error message test");
  return actAndAwaitResponse(page, CONTACT, async () => {
    await page.getByRole("button", { name: "Send request" }).click();
  });
}

test("CONTACT_DELIVERY_FAILED → 'We couldn't send your request. Try again in a few minutes.'", async ({
  page,
}) => {
  // Canned: the test mailbox accepts every message. backend/tests/test_contact.py
  // produces this response from real SMTP failures.
  await mockApi(page, CONTACT, 503, {
    detail: {
      code: "CONTACT_DELIVERY_FAILED",
      message: "We couldn't send your request. Try again in a few minutes.",
    },
  });
  expect((await submit(page)).status()).toBe(503);
  await expectSafeMessage(
    page,
    "We couldn't send your request. Try again in a few minutes.",
  );
});

test("RATE_LIMITED → 'Too many requests. Try again later.'", async ({
  page,
}) => {
  // Canned: the test backend's limits are raised so the suite can submit
  // freely. backend/tests/test_contact.py reaches the real limit.
  await mockApi(page, CONTACT, 429, {
    detail: {
      code: "RATE_LIMITED",
      message: "Too many requests. Try again later.",
    },
  });
  expect((await submit(page)).status()).toBe(429);
  await expectSafeMessage(page, "Too many requests. Try again later.");
});

test("VALIDATION_FAILED from the server marks the reply address", async ({
  page,
}) => {
  await changeRequest(page, CONTACT, {
    body: (body) => ({ ...body, reply_to: "not-an-address" }),
  });
  const response = await submit(page);
  expect(response.status()).toBe(422);
  expect((await response.json()).detail.code).toBe("VALIDATION_FAILED");
  await expectSafeMessage(page, "Check the highlighted fields and try again.");
  await expect(
    page.getByLabel("Your email address"),
  ).toHaveAccessibleDescription(/Enter a valid email address\./);
});
