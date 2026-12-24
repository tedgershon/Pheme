"use client";

import { useQuery } from "@tanstack/react-query";
import { Trophy } from "lucide-react";
import { usePathname } from "next/navigation";
import { SegmentedControl } from "@/components/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import { HotStreaks } from "@/features/leaderboard/hot-streaks";
import { PointsBoard } from "@/features/leaderboard/points-board";
import { pointsLeaderboardQuery } from "@/features/leaderboard/queries";
import {
  PERIOD_LABELS,
  periodCaption,
} from "@/features/leaderboard/ranking-period";
import { TopClimbers } from "@/features/leaderboard/top-climbers";
import { YourRankCard } from "@/features/leaderboard/your-rank-card";
import { TopicMenu } from "@/features/market-topics/topic-menu";
import {
  BOARD_PERIODS,
  type LeaderboardFilters,
  leaderboardFilters,
  leaderboardPath,
  pushFilterPath,
} from "@/lib/filter-paths";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";

export default function LeaderboardPage() {
  const { isDemo } = useSession();
  const { user } = useMe();
  // The path is the filter: /leaderboard[/month|/all][/<topic>].
  const { period, topic } = leaderboardFilters(usePathname());
  const show = (next: Partial<LeaderboardFilters>) =>
    pushFilterPath(leaderboardPath({ period, topic, ...next }));
  const points = useQuery(pointsLeaderboardQuery(period, topic));

  return (
    <div className="space-y-6 pt-4 pb-10">
      <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
        Leaderboard
      </h1>

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Period"
          options={BOARD_PERIODS}
          value={period}
          onChange={(next) => show({ period: next })}
          renderLabel={(p) => PERIOD_LABELS[p]}
          tone="brand"
        />
        <TopicMenu value={topic} onChange={(next) => show({ topic: next })} />
        <p className="ml-auto text-xs font-medium text-muted-foreground">
          {periodCaption(period)}
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div key={`${period}-${topic}`} className="min-w-0 animate-fade-in">
          {points.isPending ? (
            <div className="flex justify-center py-16">
              <Spinner className="size-6" />
            </div>
          ) : !points.data ? (
            <p role="alert" className="text-sm text-muted-foreground">
              Leaderboard rankings are unavailable.
            </p>
          ) : points.data.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-14 text-center">
              <Trophy
                aria-hidden="true"
                className="size-8 text-muted-foreground/60"
              />
              <h2 className="font-bold">
                No calls have resolved{" "}
                {period === "all_time"
                  ? "yet"
                  : PERIOD_LABELS[period].toLowerCase()}
              </h2>
              <p className="max-w-sm text-sm text-muted-foreground">
                Points come from markets that resolve
                {topic ? ` in ${topic}` : ""}. Check back as markets close.
              </p>
            </div>
          ) : (
            <PointsBoard
              entries={points.data}
              userId={isDemo ? null : user.id}
              period={period}
            />
          )}
        </div>

        <aside className="space-y-4" aria-label="More rankings">
          <YourRankCard entries={points.data} period={period} />
          <TopClimbers period={period} topic={topic} />
          <HotStreaks />
        </aside>
      </div>
    </div>
  );
}
