// The local stack's test mailbox (Mailpit), which receives contact-form
// requests (#167) in place of the private inbox a deployment uses. Its SMTP and
// web ports sit beside the stack's API port in supabase/config.toml
// (45321 → web 45324, SMTP 45325; the migration harness adds 10000).

import { expect } from "@playwright/test";
import { localStack } from "./local-stack";
import { fixtureFetch } from "./stack-lock";

/** Same as CONTACT_TEST_INBOX in scripts/configure_local_env.py. */
export const CONTACT_TEST_INBOX = "contact-inbox@example.test";
export const CONTACT_TEST_SENDER =
  "Pheme contact form <contact-form@example.test>";

function apiPort(): number {
  return Number(new URL(localStack().supabaseUrl).port);
}

export function mailboxUrl(): string {
  return `http://127.0.0.1:${apiPort() + 3}`;
}

export function mailboxSmtpPort(): number {
  return apiPort() + 4;
}

interface Address {
  Name: string;
  Address: string;
}

export interface MailboxMessage {
  ID: string;
  Subject: string;
  From: Address;
  To: Address[];
  ReplyTo: Address[];
  Text: string;
}

/** Waits for the one message whose text contains `token`, then returns it. */
export async function receivedMessage(
  token: string,
  timeout = 15_000,
): Promise<MailboxMessage> {
  let id = "";
  await expect(async () => {
    const response = await fetch(
      `${mailboxUrl()}/api/v1/search?query=${encodeURIComponent(`"${token}"`)}`,
    );
    expect(response.ok).toBe(true);
    const found = (await response.json()) as { messages: { ID: string }[] };
    expect(found.messages).toHaveLength(1);
    id = found.messages[0].ID;
  }).toPass({ timeout });
  const response = await fetch(`${mailboxUrl()}/api/v1/message/${id}`);
  expect(response.ok).toBe(true);
  return (await response.json()) as MailboxMessage;
}

/** Number of messages whose text contains `token`. */
export async function countMessages(token: string): Promise<number> {
  const response = await fetch(
    `${mailboxUrl()}/api/v1/search?query=${encodeURIComponent(`"${token}"`)}`,
  );
  expect(response.ok).toBe(true);
  return ((await response.json()) as { messages_count: number }).messages_count;
}

export async function deleteMessages(ids: string[]) {
  if (ids.length === 0) return;
  await fixtureFetch(`${mailboxUrl()}/api/v1/messages`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ IDs: ids }),
  });
}
