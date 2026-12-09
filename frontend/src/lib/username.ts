/** Public usernames: ASCII letters and digits, stored in lowercase (#160). */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
const USERNAME_RE = /^[a-z0-9]{3,20}$/;

/** The API's wording for a username outside the rule. */
export const USERNAME_RULE =
  "Username must be 3 to 20 characters, using only letters and numbers.";

/** The username as the API stores it: trimmed and lowercased. */
export function normalizeUsername(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** The error to show beside the Username field, or null when it is valid. */
export function usernameError(value: string): string | null {
  return USERNAME_RE.test(normalizeUsername(value)) ? null : USERNAME_RULE;
}

/** The optional display name as the API stores it: collapsed spaces, or null. */
export function normalizeDisplayName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, " ");
  return name || null;
}
