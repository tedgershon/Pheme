"use client";

import { BadgeIcon } from "@/components/badge-icon";
import type { BadgeDefinition } from "@/lib/types";

/** A badge beside a leaderboard name, labeled with its tier name. */
export function BadgeCircle({
  badge,
  size = 24,
}: {
  badge: BadgeDefinition;
  size?: number;
}) {
  return (
    <span
      role="img"
      title={badge.name}
      aria-label={badge.name}
      className="inline-flex shrink-0"
    >
      <BadgeIcon
        track={badge.track}
        tier={badge.tier}
        color={badge.color}
        earned
        size={size}
      />
    </span>
  );
}
