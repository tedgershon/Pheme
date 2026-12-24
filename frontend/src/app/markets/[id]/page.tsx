import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { permanentRedirect, redirect } from "next/navigation";
import { marketIdForSlugQuery, marketQuery } from "@/features/markets/queries";
import {
  ALL_TOPICS_SEGMENT,
  MARKETS_PATH,
  topicFromSlug,
} from "@/lib/filter-paths";
import { isMarketId, marketPath } from "@/lib/market-paths";
import { getQueryClient } from "@/lib/query/client";
import { betsForMarketQuery } from "@/lib/query/queries/markets";
import { MarketsView } from "../markets-view";
import MarketDetailClient from "./detail-client";
import MarketSlugClient from "./slug-client";

// One segment under /markets names one of (see market-paths.ts):
//   all      the unfiltered list, which lives at /markets (redirect)
//   <topic>  the list filtered to that topic
//   <uuid>   a market link from before slugs (redirect to its slug)
//   <slug>   a market page
//
// Server requests carry no session, so only public markets are found here.
// For a private market (pending review or denied) the client repeats the
// lookup with the viewer's session, which applies the same visibility rules.
// The server lookups therefore do not retry: a miss goes straight to the client.
//
// Prefetch failures are swallowed: the client refetches on mount, so a
// transient backend error shouldn't crash the worker (which surfaces as
// "Jest worker exceeded retry limit" in dev).
export default async function MarketsSegmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: segment } = await params;
  if (segment === ALL_TOPICS_SEGMENT) redirect(MARKETS_PATH);
  const topic = topicFromSlug(segment);
  if (topic) return <MarketsView topic={topic} />;

  const qc = getQueryClient();

  if (isMarketId(segment)) {
    const market = await qc
      .fetchQuery({ ...marketQuery(segment), retry: false })
      .catch(() => undefined);
    if (market?.slug) permanentRedirect(marketPath(market));
    // The client loads it with the session and shows the slug path.
    return <MarketDetailClient id={segment} />;
  }

  // The slug lookup also fills the market record, so the page and its chart
  // render immediately.
  const idForSlug = marketIdForSlugQuery(qc, segment);
  await qc.prefetchQuery({ ...idForSlug, retry: false });
  const id = qc.getQueryData(idForSlug.queryKey);
  if (id) await qc.prefetchQuery(betsForMarketQuery(id));
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <MarketSlugClient slug={segment} />
    </HydrationBoundary>
  );
}
