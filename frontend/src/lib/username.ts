/** Public usernames: ASCII letters and digits, stored in lowercase (#160). */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
const USERNAME_RE = /^[a-z0-9]{3,20}$/;

/** Display names: the characters the API accepts (`DISPLAY_NAME_ALLOWED_RE`). */
export const DISPLAY_NAME_MAX_LENGTH = 32;

/** The API's wording for a username that is too short. */
export const USERNAME_TOO_SHORT = "Your username must be at least 3 characters";

/** The API's wording for any other username outside the rule. */
export const USERNAME_RULE =
  "Username must be 3 to 20 characters, using only letters and numbers.";

/**
 * The API's wording for a username with profanity or a slur in it (#191). The
 * API checks names at save time; the term list never reaches the browser.
 */
export const USERNAME_NOT_ALLOWED =
  "Choose a different username. Usernames can't contain profanity or slurs.";

/**
 * The API's wording for a display name with profanity or a slur in it (#194).
 * As with usernames, the API checks a new or changed name at save time.
 */
export const DISPLAY_NAME_NOT_ALLOWED =
  "Choose a different display name. Display names can't contain profanity or slurs.";

/** The API's wording for a display name over the length limit. */
export const DISPLAY_NAME_TOO_LONG = `Display name is too long. Please keep it to ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`;

/** The API's wording for a display name with a character it does not accept. */
export const DISPLAY_NAME_CHARACTERS =
  "Display name contains unsupported characters. Use letters, numbers, spaces, periods, underscores, or hyphens.";

/** Whether an API message is about the display name, so it belongs on its field. */
export function isDisplayNameRuleMessage(message: string): boolean {
  return (
    message === DISPLAY_NAME_NOT_ALLOWED ||
    message === DISPLAY_NAME_TOO_LONG ||
    message === DISPLAY_NAME_CHARACTERS
  );
}

/** Whether an API message is about the username, so it belongs on its field. */
export function isUsernameRuleMessage(message: string): boolean {
  return (
    message === USERNAME_TOO_SHORT ||
    message === USERNAME_RULE ||
    message === USERNAME_NOT_ALLOWED
  );
}

/** The username as the API stores it: trimmed and lowercased. */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * What the Username field keeps of typed or pasted text: lowercase letters and
 * digits only, up to the limit. Anything else never enters the field.
 */
export function filterUsernameInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, USERNAME_MAX_LENGTH);
}

/**
 * What the Display Name field keeps of typed or pasted text: letters, digits,
 * spaces, periods, underscores and hyphens, up to the limit.
 */
export function filterDisplayNameInput(value: string): string {
  return value
    .replace(/[^A-Za-z0-9 ._-]/g, "")
    .slice(0, DISPLAY_NAME_MAX_LENGTH);
}

/** The error to show beside the Username field, or null when it is valid. */
export function usernameError(value: string): string | null {
  const username = normalizeUsername(value);
  if (username.length < USERNAME_MIN_LENGTH) return USERNAME_TOO_SHORT;
  return USERNAME_RE.test(username) ? null : USERNAME_RULE;
}

/** The optional display name as the API stores it: collapsed spaces, or null. */
export function normalizeDisplayName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, " ");
  return name || null;
}
