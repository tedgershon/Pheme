/**
 * How other users see someone (#160): the display name when one is set, with
 * the username beneath it, or the username alone. The Andrew ID is private to
 * its owner and never part of a public identity.
 */
export interface PublicIdentity {
  username: string;
  display_name: string | null;
}

/** The main label: the display name, or the username when none is set. */
export function primaryName(person: PublicIdentity): string {
  // An older API may return no username; never render an empty label.
  return person.display_name?.trim() || person.username || "";
}

/** The second line: the username, shown only beneath a display name. */
export function secondaryName(person: PublicIdentity): string | null {
  return person.display_name?.trim() && person.username
    ? person.username
    : null;
}
