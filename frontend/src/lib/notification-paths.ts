import { marketPath } from "@/lib/market-paths";
import type { NotificationResponse } from "@/lib/types";

/**
 * Where a notification row leads, or null for a plain-text notice.
 *
 * A badge award opens Rewards whatever its metadata holds, so rows stored
 * before the menu linked them still open it. A review request opens the admin
 * queue at its market; any other notice with a market ID opens that market.
 */
export function notificationHref(
  n: Pick<NotificationResponse, "type" | "metadata" | "market_slug">,
): string | null {
  if (n.type === "badge_earned") return "/rewards";
  const id = n.metadata?.market_id;
  if (typeof id !== "string") return null;
  return n.type === "market_submitted"
    ? `/admin/review?marketId=${id}`
    : marketPath({ id, slug: n.market_slug });
}
