// Market page paths (#138). A market's page is /markets/<slug>, where the slug
// comes from its title and never changes. Links made before slugs name the
// market by UUID; /markets/<uuid> redirects to the slug path.
//
// /markets/<segment> is shared with the filter paths in filter-paths.ts. The
// database never gives a market a slug that is a topic segment, "all",
// "create" or UUID-shaped (private.market_slug_reserved), so the segment's form
// says what it names.

import { MARKETS_PATH } from "./filter-paths";

const MARKET_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a /markets segment names a market by UUID rather than by slug. */
export function isMarketId(segment: string) {
  return MARKET_ID.test(segment);
}

/**
 * A market's page: its slug path, or its UUID path (which redirects) when only
 * the ID is known.
 */
export function marketPath(market: { id: string; slug?: string | null }) {
  return `${MARKETS_PATH}/${market.slug || market.id}`;
}
