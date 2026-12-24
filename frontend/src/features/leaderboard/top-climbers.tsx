"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUp, TrendingUp } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { PersonAvatar } from "@/features/profile/person-avatar";
import { primaryName } from "@/features/profile/public-name";
import type { BoardPeriod } from "@/lib/filter-paths";
import type { ClimberPeriod } from "@/lib/types";
import { cn } from "@/lib/utils";
import { climbersLeaderboardQuery } from "./queries";
import { CARD, NameBadges, useBadgeLookup } from "./ranking-parts";

export function TopClimbers({
  period,
  topic,
}: {
  period: BoardPeriod;
  topic: string | null;
}) {
  // Climbers track today, this week or this month; on All time the rail
  // keeps showing This week and says so.
  const climberPeriod: ClimberPeriod =
    period === "monthly" ? "monthly" : "weekly";
  const { data, isPending } = useQuery(
    climbersLeaderboardQuery(climberPeriod, topic),
  );
  const shown = data?.slice(0, 4);
  const badgesFor = useBadgeLookup(shown);
  const caption =
    period === "all_time"
      ? "Climbers track today, this week or this month. Showing this week."
      : `Places gained on the points board since ${climberPeriod === "weekly" ? "Monday" : "the 1st"}.`;

  return (
    <section
      aria-labelledby="climbers-heading"
      className={cn(CARD, "px-4 pt-4 pb-2")}
    >
      <h2
        id="climbers-heading"
        className="flex items-center gap-2 text-base leading-6 font-bold"
      >
        <TrendingUp aria-hidden="true" className="size-4 text-success" />
        Top climbers
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
      {isPending ? (
        <div className="flex justify-center py-6">
          <Spinner className="size-5" />
        </div>
      ) : !data ? (
        <p className="py-4 text-sm text-muted-foreground">
          Climbers are unavailable.
        </p>
      ) : data.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          Nobody has moved up yet. Rankings shift as markets resolve.
        </p>
      ) : (
        <ol className="pt-1.5">
          {shown?.map((c) => (
            <li key={c.id} className="flex items-center gap-2.5 py-2.5">
              <PersonAvatar
                name={primaryName(c)}
                avatarUrl={c.avatar_url}
                size={28}
                className="text-[11px] font-semibold"
              />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm leading-5 font-semibold">
                  <span className="truncate">{primaryName(c)}</span>
                  <NameBadges badges={badgesFor(c)} />
                </p>
                <p className="text-xs font-medium text-muted-foreground tabular-nums">
                  #{c.starting_rank} {"→"} #{c.current_rank}
                </p>
              </div>
              <span className="inline-flex items-center gap-0.5 rounded-full bg-success py-0.5 pr-2 pl-1.5 text-[13px] leading-[18px] font-bold text-success-foreground tabular-nums">
                <ArrowUp
                  aria-hidden="true"
                  className="size-3"
                  strokeWidth={2.75}
                />
                {c.places_gained}
                <span className="sr-only"> places</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
