"use client";

import { useQuery } from "@tanstack/react-query";
import { Spinner } from "@/components/ui/spinner";
import { PersonAvatar } from "@/features/profile/person-avatar";
import { primaryName } from "@/features/profile/public-name";
import { StreakFlame } from "@/features/streaks/streak-pill";
import { useSession } from "@/lib/SessionProvider";
import { cn } from "@/lib/utils";
import { myWinStreakQuery, winStreakLeaderboardQuery } from "./queries";
import { CARD, NameBadges, useBadgeLookup } from "./ranking-parts";

export function HotStreaks() {
  const { isDemo } = useSession();
  const { data, isPending } = useQuery(winStreakLeaderboardQuery());
  const mine = useQuery({ ...myWinStreakQuery(), enabled: !isDemo });
  const shown = data?.slice(0, 4);
  const badgesFor = useBadgeLookup(shown);

  return (
    <section
      aria-labelledby="streaks-heading"
      className={cn(CARD, "px-4 pt-4 pb-2")}
    >
      <h2
        id="streaks-heading"
        className="flex items-center gap-2 text-base leading-6 font-bold"
      >
        <StreakFlame className="size-4" />
        Hot streaks
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Most resolved markets won in a row, right now.
      </p>
      {isPending ? (
        <div className="flex justify-center py-6">
          <Spinner className="size-5" />
        </div>
      ) : !data ? (
        <p className="py-4 text-sm text-muted-foreground">
          Win streaks are unavailable.
        </p>
      ) : data.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No running win streaks yet. Win a resolved market to start one.
        </p>
      ) : (
        <ol className="pt-1.5">
          {shown?.map((s) => (
            <li key={s.id} className="flex items-center gap-2.5 py-2.5">
              <span className="w-5 text-[13px] font-bold text-muted-foreground tabular-nums">
                {s.rank}
              </span>
              <PersonAvatar
                name={primaryName(s)}
                avatarUrl={s.avatar_url}
                size={28}
                className="text-[11px] font-semibold"
              />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm leading-5 font-semibold">
                  <span className="truncate">{primaryName(s)}</span>
                  <NameBadges badges={badgesFor(s)} />
                </p>
                <p className="text-xs font-medium text-muted-foreground">
                  {s.current_streak >= s.longest_streak
                    ? "Personal best"
                    : `Best ${s.longest_streak}`}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-feature-ink py-[3px] pr-2.5 pl-2 text-white">
                <StreakFlame className="size-[13px]" />
                <span className="text-[15px] leading-5 font-bold tabular-nums">
                  {s.current_streak}
                </span>
                <span className="text-xs font-medium text-[#b9c3d3]">
                  {s.current_streak === 1 ? "win" : "wins"}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {!isDemo && mine.data && (
        <p className="flex gap-1.5 border-t border-border py-2.5 text-xs">
          <span className="font-semibold">You</span>
          <span className="text-muted-foreground">
            {mine.data.current_streak === 0
              ? `No win streak right now · best ${mine.data.longest_streak}`
              : `${mine.data.current_streak} ${mine.data.current_streak === 1 ? "win" : "wins"} in a row · best ${mine.data.longest_streak}`}
          </span>
        </p>
      )}
    </section>
  );
}
