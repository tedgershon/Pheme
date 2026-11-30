"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import Image from "next/image";
import { useState } from "react";
import { BadgeCircle } from "@/components/badge";
import { FilterButtons } from "@/components/filter-buttons";
import { TartanCoin } from "@/components/tartan-coin";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { CATEGORIES } from "@/lib/constants";
import { useMe } from "@/lib/query/queries/auth";
import {
  badgesQuery,
  climbersLeaderboardQuery,
  leaderboardQuery,
  pointsLeaderboardQuery,
} from "@/lib/query/queries/leaderboard";
import type { LeaderboardProfile, RankingPeriod, UserBadge } from "@/lib/types";
import { cn } from "@/lib/utils";

const TRACK_ORDER = [
  "steel_baron",
  "oracle",
  "architect",
  "degen",
  "whale",
] as const;

function getEquippedIds(entry: LeaderboardProfile): string[] {
  return Object.values(entry.equipped_badges);
}

function getEquippedBadges(
  entry: LeaderboardProfile,
  userBadges: UserBadge[],
): UserBadge[] {
  return TRACK_ORDER.map((track) => {
    const selectedBadgeId = entry.equipped_badges[track];
    if (!selectedBadgeId) return null;

    return (
      userBadges.find(
        (candidate) =>
          candidate.track === track && candidate.badge_id === selectedBadgeId,
      ) ?? null
    );
  }).filter((badge): badge is UserBadge => Boolean(badge));
}

function RankBadge({ rank }: { rank: number }) {
  if (rank <= 3) {
    return (
      <div
        className={`flex size-5 items-center justify-center rounded-full text-white text-[10px] font-bold ${
          rank === 1
            ? "bg-yellow-500"
            : rank === 2
              ? "bg-gray-400"
              : "bg-amber-700"
        }`}
      >
        {rank}
      </div>
    );
  }
  return (
    <div className="flex size-5 items-center justify-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground">
      {rank}
    </div>
  );
}

function UserAvatar({
  displayName,
  avatarUrl,
  rank,
}: {
  displayName: string;
  avatarUrl: string | null;
  rank: number;
}) {
  const initials = displayName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <div className="relative shrink-0">
      <div className="flex size-10 items-center justify-center overflow-hidden rounded-full border-2 border-border bg-muted text-sm font-medium text-muted-foreground">
        {avatarUrl ? (
          <Image
            src={avatarUrl}
            alt=""
            width={40}
            height={40}
            sizes="40px"
            quality={100}
            className="size-full object-cover"
          />
        ) : (
          initials
        )}
      </div>
      <div className="absolute -bottom-1 -right-1">
        <RankBadge rank={rank} />
      </div>
    </div>
  );
}

function RankingValue({ value, points }: { value: number; points: boolean }) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 text-base font-semibold",
        value > 0
          ? "text-success"
          : value < 0
            ? "text-danger"
            : "text-muted-foreground",
      )}
    >
      {value > 0 ? "+" : ""}
      {!points && <TartanCoin size={16} />}
      {value.toLocaleString()}
      {points && " pts"}
    </div>
  );
}

const PERIOD_LABELS: Record<RankingPeriod, string> = {
  daily: "Today",
  weekly: "This week",
  monthly: "This month",
  all_time: "All time",
};
const CLIMBER_PERIODS = ["daily", "weekly", "monthly"] as const;
const PERIODS = [...CLIMBER_PERIODS, "all_time"] as const;
const BOARDS = ["Net worth", "Points", "Top climbers"] as const;

export default function LeaderboardPage() {
  const { user } = useMe();
  const [board, setBoard] = useState<(typeof BOARDS)[number]>("Net worth");
  const [period, setPeriod] = useState<RankingPeriod>("weekly");
  const [topic, setTopic] = useState("All");
  const category = topic === "All" ? null : topic;
  const netWorth = useQuery({
    ...leaderboardQuery(),
    enabled: board === "Net worth",
  });
  const points = useQuery({
    ...pointsLeaderboardQuery(period, category),
    enabled: board === "Points",
  });
  const climberPeriod = period === "all_time" ? "weekly" : period;
  const climbers = useQuery({
    ...climbersLeaderboardQuery(climberPeriod, category),
    enabled: board === "Top climbers",
  });
  const { data: rawEntries, isPending } = {
    "Net worth": netWorth,
    Points: points,
    "Top climbers": climbers,
  }[board];
  const entries =
    board === "Net worth"
      ? [...(netWorth.data ?? [])].sort((a, b) => b.gain - a.gain)
      : (rawEntries ?? []);
  const withEquipped = entries.filter(
    (entry) => getEquippedIds(entry).length > 0,
  );

  const badgeResults = useQueries({
    queries: withEquipped.map((entry) => ({
      ...badgesQuery(entry.id),
    })),
  });

  const unavailableBadges = new Set(
    withEquipped
      .filter((_, i) => badgeResults[i]?.isError && !badgeResults[i]?.data)
      .map((entry) => entry.id),
  );
  const badgeMap: Record<string, UserBadge[]> = {};
  for (let i = 0; i < withEquipped.length; i++) {
    const entry = withEquipped[i];
    const badges = badgeResults[i]?.data ?? [];
    const equippedSet = new Set(getEquippedIds(entry));
    const equipped = badges.filter((b) => equippedSet.has(b.badge_id));
    if (equipped.length > 0) badgeMap[entry.id] = equipped;
  }

  return (
    <div className="space-y-6">
      <section className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Leaderboard</h1>
        <p className="text-sm text-muted-foreground">
          {board === "Net worth"
            ? "Net-worth gain includes coins held in open bets."
            : board === "Points"
              ? "Points are net profit from bets on markets resolved in the selected period."
              : "Top climbers gained places on the cumulative points leaderboard during the selected period."}
        </p>
      </section>

      <div className="space-y-4">
        <FilterButtons
          label="Ranking"
          options={BOARDS}
          selected={board}
          onSelect={setBoard}
        />
        {board !== "Net worth" && (
          <>
            <FilterButtons
              label="Period"
              options={board === "Top climbers" ? CLIMBER_PERIODS : PERIODS}
              selected={board === "Top climbers" ? climberPeriod : period}
              onSelect={setPeriod}
              labels={PERIOD_LABELS}
            />
            <FilterButtons
              label="Category"
              options={["All", ...CATEGORIES]}
              selected={topic}
              onSelect={setTopic}
            />
          </>
        )}
      </div>

      {isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-6" />
        </div>
      ) : !rawEntries ? (
        <p role="alert" className="text-sm text-muted-foreground">
          Leaderboard rankings are unavailable.
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {board === "Net worth"
            ? "No rankings yet."
            : board === "Points"
              ? "No settled bets match these filters."
              : "No one gained places for these filters."}
        </p>
      ) : (
        <Card size="sm" className="!gap-0 !py-0">
          <CardContent className="divide-y divide-border !p-0">
            {entries.map((entry, i) => {
              const rank =
                "current_rank" in entry
                  ? entry.current_rank
                  : "rank" in entry
                    ? entry.rank
                    : i + 1;
              const isCurrentUser = entry.id === user.id;
              const userBadges = badgeMap[entry.id] ?? [];
              const equippedBadges = getEquippedBadges(entry, userBadges);

              return (
                <div
                  key={entry.id}
                  className={`flex items-center gap-4 px-5 py-3 ${isCurrentUser ? "bg-primary/5" : ""}`}
                >
                  <UserAvatar
                    displayName={entry.display_name}
                    avatarUrl={entry.avatar_url}
                    rank={rank}
                  />

                  <div className="flex flex-1 min-w-0 items-center gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold leading-snug truncate">
                          {entry.display_name}
                          {isCurrentUser && (
                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                              (you)
                            </span>
                          )}
                        </p>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {entry.andrew_id}
                      </p>
                    </div>

                    {unavailableBadges.has(entry.id) && (
                      <p className="text-xs text-muted-foreground">
                        Equipped badges are unavailable.
                      </p>
                    )}
                    {equippedBadges.length > 0 && (
                      <div className="flex shrink-0 items-center justify-start gap-2">
                        {equippedBadges.map((badge) => (
                          <BadgeCircle
                            key={badge.track}
                            badge={badge}
                            size={36}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {"places_gained" in entry ? (
                    <div className="shrink-0 text-right">
                      <p className="text-base font-semibold text-success">
                        +{entry.places_gained}{" "}
                        {entry.places_gained === 1 ? "place" : "places"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Rank {entry.starting_rank} → {entry.current_rank}
                      </p>
                    </div>
                  ) : (
                    <RankingValue
                      value={"points" in entry ? entry.points : entry.gain}
                      points={"points" in entry}
                    />
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
