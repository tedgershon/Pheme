"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import type { BoardPeriod } from "@/lib/filter-paths";
import { useMe } from "@/lib/query/queries/auth";
import { portfolioQuery } from "@/lib/query/queries/portfolio";
import { useSession } from "@/lib/SessionProvider";
import { SIGN_IN_PATH } from "@/lib/sign-in-redirect";
import type { PointsEntry } from "@/lib/types";
import { cn } from "@/lib/utils";
import { findMyStanding, formatPoints, rankedCount } from "./points";
import { myWinStreakQuery } from "./queries";

export function YourRankCard({
  entries,
  period,
}: {
  entries: PointsEntry[] | undefined;
  period: BoardPeriod;
}) {
  const { isDemo } = useSession();
  const { user } = useMe();
  const streak = useQuery({ ...myWinStreakQuery(), enabled: !isDemo });
  const bets = useQuery({ ...portfolioQuery(), enabled: !isDemo });
  const mine = entries && !isDemo ? findMyStanding(entries, user.id) : null;
  const label =
    period === "weekly"
      ? "YOUR RANK THIS WEEK"
      : period === "monthly"
        ? "YOUR RANK THIS MONTH"
        : "YOUR RANK, ALL TIME";

  if (isDemo) {
    return (
      <section className="flex flex-col gap-3 rounded-2xl bg-feature-ink p-5 text-white">
        <p className="text-[11px] leading-[14px] font-extrabold tracking-[0.1em] text-gold">
          {label}
        </p>
        <p className="text-sm text-[#b9c3d3]">
          Sign in to see your rank, points and win streak.
        </p>
        <Link
          href={SIGN_IN_PATH}
          className={cn(buttonVariants(), "h-11 w-full")}
        >
          Sign in
        </Link>
      </section>
    );
  }

  // Progress toward the next rank: where you sit between the rank below and
  // the rank above.
  let progress = 0;
  if (mine?.ahead) {
    const index = entries?.findIndex((e) => e.id === user.id) ?? -1;
    const below = entries?.[index + 1]?.points ?? mine.entry.points;
    const above = mine.entry.points + mine.ahead.gap;
    progress =
      above > below ? (mine.entry.points - below) / (above - below) : 0;
  } else if (mine) {
    progress = 1;
  }
  const myBets = bets.data?.filter((bet) => bet.user_id === user.id).length;

  return (
    <section
      aria-label="Your rank"
      className="flex flex-col gap-3.5 rounded-2xl bg-feature-ink p-5 text-white"
    >
      <p className="text-[11px] leading-[14px] font-extrabold tracking-[0.1em] text-gold">
        {label}
      </p>
      <p className="flex items-baseline gap-2 whitespace-nowrap">
        <span className="text-[52px] leading-[56px] font-extrabold tracking-[-0.04em] tabular-nums">
          {mine ? `#${mine.entry.rank}` : "–"}
        </span>
        <span className="text-sm font-bold text-[#b9c3d3]">
          {mine ? `of ${rankedCount(mine.ranked)} ranked` : "Not ranked yet"}
        </span>
      </p>
      <div className="space-y-2">
        <p className="text-[13px] leading-[18px] font-bold">
          {!mine
            ? "Make a call on a market that resolves in this period to get on the board."
            : mine.ahead
              ? `${mine.ahead.gap.toLocaleString("en-US")} pts to pass #${mine.ahead.rank}`
              : "You’re on top. Keep it that way."}
        </p>
        {mine && (
          <div className="h-2 overflow-hidden rounded-full bg-[#2b3c58]">
            <div
              className="h-full origin-left rounded-full bg-brand-accent transition-transform duration-300 ease-out"
              style={{
                transform: `scaleX(${Math.max(0.04, Math.min(1, progress))})`,
              }}
            />
          </div>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {(
          [
            [mine ? formatPoints(mine.entry.points) : "0", "pts"],
            [
              streak.data ? String(streak.data.current_streak) : "–",
              "win streak",
            ],
            [myBets === undefined ? "–" : String(myBets), "open bets"],
          ] as const
        ).map(([value, unit]) => (
          <div
            key={unit}
            className="flex flex-col gap-0.5 rounded-[10px] bg-[#2b3c58] px-3 py-2.5"
          >
            <dd className="order-1 text-lg leading-[22px] font-extrabold tracking-[-0.02em] tabular-nums">
              {value}
            </dd>
            <dt className="order-2 text-[11px] leading-[14px] font-semibold text-[#b9c3d3]">
              {unit}
            </dt>
          </div>
        ))}
      </dl>
      <Link href="/markets" className={cn(buttonVariants(), "h-11 w-full")}>
        Make a call to climb
      </Link>
    </section>
  );
}
