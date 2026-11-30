import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { getQueryClient } from "@/lib/query/client";
import { pointsLeaderboardQuery } from "@/lib/query/queries/leaderboard";
import LeaderboardClient from "./leaderboard-client";

// Prefetches this week's points board so the podium paints with data; the
// rails load in the browser. Failures are swallowed and the client refetches.
export default async function LeaderboardPage() {
  const qc = getQueryClient();
  await qc.prefetchQuery(pointsLeaderboardQuery("weekly", null));
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <LeaderboardClient />
    </HydrationBoundary>
  );
}
