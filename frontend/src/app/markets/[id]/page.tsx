import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { redirect } from "next/navigation";
import {
  ALL_TOPICS_SEGMENT,
  MARKETS_PATH,
  topicFromSlug,
} from "@/lib/filter-paths";
import { getQueryClient } from "@/lib/query/client";
import { betsForMarketQuery, marketQuery } from "@/lib/query/queries/markets";
import { MarketsView } from "../markets-view";
import MarketDetailClient from "./detail-client";

// /markets/<topic> is the markets list filtered to that topic, and
// /markets/all redirects to the unfiltered /markets. Market ids are UUIDs, so
// they never match a topic slug.
//
// otherwise prefetches the core market record + bet history in parallel so
// the detail page renders immediately, charts and all
//
// prefetch failures are swallowed — the client refetches on mount, so a
// transient backend error shouldn't crash the worker (which surfaces as
// "Jest worker exceeded retry limit" in dev)
export default async function MarketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id === ALL_TOPICS_SEGMENT) redirect(MARKETS_PATH);
  const topic = topicFromSlug(id);
  if (topic) return <MarketsView topic={topic} />;

  const qc = getQueryClient();
  await Promise.all([
    qc.prefetchQuery(marketQuery(id)),
    qc.prefetchQuery(betsForMarketQuery(id)),
  ]);
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <MarketDetailClient id={id} />
    </HydrationBoundary>
  );
}
