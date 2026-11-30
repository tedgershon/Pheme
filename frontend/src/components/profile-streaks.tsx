"use client";

import { useQuery } from "@tanstack/react-query";
import { Globe, Lock, Trophy } from "lucide-react";
import type { ReactNode } from "react";
import { StreakFlame } from "@/components/streak-pill";
import { useMe } from "@/lib/query/queries/auth";
import {
  myWinStreakQuery,
  winStreakLeaderboardQuery,
} from "@/lib/query/queries/leaderboard";
import { streakWeek } from "@/lib/streak";
import { cn } from "@/lib/utils";

function Tile({
  title,
  visibility,
  children,
}: {
  title: string;
  visibility: { icon: ReactNode; label: string };
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-background p-3.5">
      <div className="flex items-center gap-1.5">
        <p className="text-xs font-semibold text-muted-foreground">{title}</p>
        <span aria-hidden="true" className="flex-1" />
        <span className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-2 pl-1.5 text-[11px] leading-[14px] font-semibold text-muted-foreground">
          {visibility.icon}
          {visibility.label}
        </span>
      </div>
      {children}
    </div>
  );
}

function BigValue({
  icon,
  value,
  unit,
}: {
  icon: ReactNode;
  value: number | string;
  unit: string;
}) {
  return (
    <p className="flex items-center gap-1.5">
      {icon}
      <span className="text-[28px] leading-[34px] font-bold tabular-nums">
        {value}
      </span>
      <span className="text-sm font-medium text-muted-foreground">{unit}</span>
    </p>
  );
}

/**
 * Profile: the private visit streak (#117) and the public win streak (#118).
 * Never shows an expired visit streak and never uses "you lost" copy.
 */
export function ProfileStreaks() {
  const { user } = useMe();
  const mine = useQuery(myWinStreakQuery());
  const board = useQuery(winStreakLeaderboardQuery());
  const current = user.current_streak;
  const longest = user.longest_streak;
  const onHotStreaks = board.data?.some((entry) => entry.id === user.id);

  return (
    <section
      aria-labelledby="streaks-heading"
      className="space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <h2 id="streaks-heading" className="text-sm font-semibold">
        Your streaks
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Tile
          title="Login streak"
          visibility={{
            icon: <Lock className="size-[11px]" />,
            label: "Private",
          }}
        >
          {current == null ? (
            <p className="text-sm text-muted-foreground">
              Your visit streak is unavailable right now.
            </p>
          ) : (
            <>
              <BigValue
                icon={<StreakFlame className="size-[22px]" />}
                value={current}
                unit={current === 1 ? "day" : "days"}
              />
              <ol className="flex gap-1.5" aria-label="Last seven days">
                {streakWeek(current).map((day, i) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed seven-day row
                    key={i}
                    className="flex flex-col items-center gap-1"
                  >
                    <span
                      className={cn(
                        "size-[18px] rounded-full border",
                        day.visited ? "bg-streak" : "bg-muted",
                        day.isToday
                          ? "border-[1.5px] border-foreground"
                          : "border-border",
                      )}
                    />
                    <span
                      className={cn(
                        "text-[10px] leading-3",
                        day.isToday
                          ? "font-bold text-foreground"
                          : "font-medium text-muted-foreground",
                      )}
                    >
                      {day.isToday ? "Today" : day.label}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted-foreground">
                {current === 1 && (longest ?? 1) <= 1
                  ? "Day 1. Come back tomorrow to start a streak."
                  : current === 1
                    ? `Fresh start. Your longest is still ${longest} days.`
                    : `Longest ${longest} ${longest === 1 ? "day" : "days"}`}
              </p>
            </>
          )}
        </Tile>
        <Tile
          title="Win streak"
          visibility={{
            icon: <Globe className="size-[11px]" />,
            label: onHotStreaks ? "On Hot streaks" : "Public",
          }}
        >
          {mine.isPending ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !mine.data ? (
            <p className="text-sm text-muted-foreground">
              Your win streak is unavailable right now.
            </p>
          ) : (
            <>
              <BigValue
                icon={
                  <Trophy
                    aria-hidden="true"
                    className="size-[22px] text-success"
                  />
                }
                value={mine.data.current_streak}
                unit={mine.data.current_streak === 1 ? "win" : "wins"}
              />
              <p className="text-xs text-muted-foreground">
                {mine.data.current_streak === 0
                  ? "Win a resolved market to start one. Break-even results don't count either way."
                  : `Longest ${mine.data.longest_streak} ${mine.data.longest_streak === 1 ? "win" : "wins"}`}
              </p>
            </>
          )}
        </Tile>
      </div>
    </section>
  );
}
