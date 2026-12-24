"use client";

import { useQuery } from "@tanstack/react-query";
import { BadgeCircle } from "@/features/rewards/badge";
import { badgeDefinitionsQuery } from "@/features/rewards/queries";
import type { BadgeDefinition, RankedProfile } from "@/lib/types";

export const CARD =
  "rounded-2xl border border-border bg-card text-card-foreground";

/**
 * Looks up the badges the server chose for each name (the equipped selection,
 * or the highest tier earned on each track) in the catalog Rewards uses, so
 * every board shows the same tier names and artwork.
 */
export function useBadgeLookup(entries: readonly RankedProfile[] | undefined) {
  const shown = (entry: RankedProfile) =>
    entry.display_badges ?? Object.values(entry.equipped_badges);
  const { data: catalog } = useQuery({
    ...badgeDefinitionsQuery(),
    enabled: entries?.some((entry) => shown(entry).length > 0) ?? false,
  });
  return (entry: RankedProfile): BadgeDefinition[] =>
    shown(entry).flatMap(
      (id) => catalog?.find((badge) => badge.id === id) ?? [],
    );
}

/** The badges after a name in a list row. */
export function NameBadges({ badges }: { badges: BadgeDefinition[] }) {
  return badges.map((badge) => (
    <BadgeCircle key={badge.id} badge={badge} size={20} />
  ));
}
