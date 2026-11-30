import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { getQueryClient } from "@/lib/query/client";
import { marketsQuery } from "@/lib/query/queries/markets";
import MarketsClient from "./markets-client";

// server component — prefetches the markets list for the topic in the path
// (/markets or /markets/<topic>) so the client renders with real data on
// first paint, no loading spinner
// prefetch failures are swallowed — client refetches on mount
export async function MarketsView({ topic }: { topic: string | null }) {
  const qc = getQueryClient();
  await qc.prefetchQuery(marketsQuery(topic ? { category: topic } : undefined));
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <MarketsClient />
    </HydrationBoundary>
  );
}
