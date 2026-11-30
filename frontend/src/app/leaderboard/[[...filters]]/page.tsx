import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { notFound, redirect } from "next/navigation";
import {
  LEADERBOARD_PATH,
  leaderboardPath,
  parseLeaderboardSegments,
} from "@/lib/filter-paths";
import { getQueryClient } from "@/lib/query/client";
import { pointsLeaderboardQuery } from "@/lib/query/queries/leaderboard";
import LeaderboardClient from "../leaderboard-client";

// /leaderboard[/month|/all][/<topic>]. An explicit /week is sent to its
// canonical path. Prefetches the points board for the path's filters so the
// podium paints with data; the rails load in the browser. Failures are
// swallowed and the client refetches.
export default async function LeaderboardPage({
  params,
}: {
  params: Promise<{ filters?: string[] }>;
}) {
  const { filters: segments = [] } = await params;
  const filters = parseLeaderboardSegments(segments);
  if (!filters) notFound();
  const canonical = leaderboardPath(filters);
  if (canonical !== [LEADERBOARD_PATH, ...segments].join("/")) {
    redirect(canonical);
  }

  const qc = getQueryClient();
  await qc.prefetchQuery(pointsLeaderboardQuery(filters.period, filters.topic));
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <LeaderboardClient />
    </HydrationBoundary>
  );
}
