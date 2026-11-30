import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { getQueryClient } from "@/lib/query/client";
import {
  pointsLeaderboardQuery,
  winStreakLeaderboardQuery,
} from "@/lib/query/queries/leaderboard";
import LeaderboardClient from "./leaderboard-client";

// Prefetches this week's points board and the hot streaks rail so the page
// paints with data; failures are swallowed and the client refetches on mount.
export default async function LeaderboardPage() {
  const qc = getQueryClient();
  await Promise.allSettled([
    qc.prefetchQuery(pointsLeaderboardQuery("weekly", null)),
    qc.prefetchQuery(winStreakLeaderboardQuery()),
  ]);
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <LeaderboardClient />
    </HydrationBoundary>
  );
}
