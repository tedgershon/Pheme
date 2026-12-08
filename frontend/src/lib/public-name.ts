/** What other members see for someone who has not chosen a display name. */
export const PUBLIC_NAME_FALLBACK = "Pheme member";

/**
 * The name other members see. An Andrew ID is private to its owner (#160), so
 * public views never fall back to it.
 */
export function publicName(displayName: string | null | undefined): string {
  const name = displayName?.trim();
  return name ? name : PUBLIC_NAME_FALLBACK;
}
