"use client";

import { BadgeIcon } from "@/components/badge-icon";
import type { UserBadge } from "@/lib/types";

/** An equipped badge beside a leaderboard name, labeled with its tier name. */
export function BadgeCircle({
  badge,
  size = 24,
}: {
  badge: UserBadge;
  size?: number;
}) {
  // Name, artwork and color all come from the one definition the badge points to.
  const def = badge.badge_definitions;
  return (
    <div role="img" title={def.name} aria-label={def.name}>
      <BadgeIcon
        track={def.track}
        tier={def.tier}
        color={def.color}
        earned
        size={size}
      />
    </div>
  );
}
