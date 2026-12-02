"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { marketIdForSlugQuery } from "@/lib/query/queries/markets";
import MarketDetailClient, {
  MarketLoading,
  MarketUnavailable,
} from "./detail-client";

/**
 * The market page for /markets/<slug>. Finds the market's ID, then renders the
 * same page as before slugs, keyed by that ID (#138).
 */
export default function MarketSlugClient({ slug }: { slug: string }) {
  const qc = useQueryClient();
  const { data: id, error } = useQuery(marketIdForSlugQuery(qc, slug));
  if (id) return <MarketDetailClient id={id} />;
  return error ? <MarketUnavailable error={error} /> : <MarketLoading />;
}
