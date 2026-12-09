// Public contact form (#167). The server validates the same rules
// (backend/schemas/contact.py) and resolves the recipient; the browser never
// knows where a request is delivered.

export const CONTACT_PATH = "/contact";

/** Mirrors the server limit (CONTACT_MESSAGE_MAX). */
export const CONTACT_MESSAGE_MAX = 2000;
export const CONTACT_ADDRESS_MAX = 254;

export const CONTACT_REQUEST_TYPES = [
  {
    value: "support",
    label: "Support",
    description: "Help with Pheme or your account.",
  },
  {
    value: "privacy",
    label: "Privacy",
    description: "Questions about the data Pheme keeps.",
  },
  {
    value: "account_deletion",
    label: "Account deletion",
    description: "Ask us to delete your Pheme account.",
  },
] as const;

export type ContactRequestType =
  (typeof CONTACT_REQUEST_TYPES)[number]["value"];

export interface ContactRequest {
  reply_to: string;
  request_type: ContactRequestType;
  message: string;
  /** Hidden honeypot; people leave it empty. */
  website: string;
}

export type ContactField = "reply_to" | "request_type" | "message";
export type ContactFieldErrors = Partial<Record<ContactField, string>>;

const FIELDS = new Set<string>(["reply_to", "request_type", "message"]);

// The same plain-address shape the server accepts (no name, spaces or
// line breaks); the server remains the authority.
const ADDRESS =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isValidReplyAddress(value: string): boolean {
  const address = value.trim();
  return address.length <= CONTACT_ADDRESS_MAX && ADDRESS.test(address);
}

/** Checks run before sending; the messages are form hints. */
export function validateContact(values: ContactRequest): ContactFieldErrors {
  const errors: ContactFieldErrors = {};
  if (!values.reply_to.trim()) {
    errors.reply_to = "Enter your email address.";
  } else if (!isValidReplyAddress(values.reply_to)) {
    errors.reply_to = "Enter a valid email address.";
  }
  // A deletion request may leave the message empty.
  if (!values.message.trim() && values.request_type !== "account_deletion") {
    errors.message = "Enter a message.";
  } else if (values.message.trim().length > CONTACT_MESSAGE_MAX) {
    errors.message = `Keep your message under ${CONTACT_MESSAGE_MAX.toLocaleString("en-US")} characters.`;
  }
  return errors;
}

/** Place the server's 422 field errors on the matching inputs. */
export function mapContactFieldErrors(
  fieldErrors: { field: string; message: string }[],
): { byField: ContactFieldErrors; unmapped: string[] } {
  const byField: ContactFieldErrors = {};
  const unmapped: string[] = [];
  for (const { field, message } of fieldErrors) {
    const key = field.replace(/^body\./, "");
    const text = message.replace(/^Value error,\s*/, "");
    if (FIELDS.has(key)) {
      byField[key as ContactField] ??= text;
    } else {
      unmapped.push(text);
    }
  }
  return { byField, unmapped };
}
