"use client";

import { BadgeIcon } from "@/components/badge-icon";
import type { BadgeDefinition } from "@/lib/types";

/** An equipped badge beside a leaderboard name, labeled with its tier name. */
export function BadgeCircle({
  badge,
  size = 24,
}: {
  badge: BadgeDefinition;
  size?: number;
}) {
  return (
    <div role="img" title={badge.name} aria-label={badge.name}>
      <BadgeIcon
        track={badge.track}
        tier={badge.tier}
        color={badge.color}
        earned
        size={size}
      />
    </div>
  );
}
