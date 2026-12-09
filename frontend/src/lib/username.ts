/** Public usernames: lowercase ASCII letters and digits (#160). */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;
const USERNAME_RE = /^[a-z0-9]{3,32}$/;

/** The API's wording for a username outside the rule. */
export const USERNAME_RULE =
  "Username must be 3 to 32 characters, using only lowercase letters and numbers.";

/** The error to show beside the Username field, or null when it is valid. */
export function usernameError(value: string): string | null {
  return USERNAME_RE.test(value.trim()) ? null : USERNAME_RULE;
}

/** The username as the API stores it. */
export function normalizeUsername(value: string): string {
  return value.trim();
}

/** The optional display name as the API stores it: collapsed spaces, or null. */
export function normalizeDisplayName(value: string): string | null {
  const name = value.trim().replace(/\s+/g, " ");
  return name || null;
}
