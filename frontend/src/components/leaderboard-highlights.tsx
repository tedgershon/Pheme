"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Flame,
  type LucideIcon,
  TrendingUp,
  Trophy,
  User,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PersonAvatar } from "@/features/profile/person-avatar";
import {
  type PublicIdentity,
  primaryName,
} from "@/features/profile/public-name";
import { findMyStanding, formatPoints, rankedCount } from "@/lib/points";
import { useMe } from "@/lib/query/queries/auth";
import {
  climbersLeaderboardQuery,
  pointsLeaderboardQuery,
  winStreakLeaderboardQuery,
} from "@/lib/query/queries/leaderboard";
import { useSession } from "@/lib/SessionProvider";
import { SIGN_IN_PATH } from "@/lib/sign-in-redirect";
import type { LeaderboardProfile } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Navy pill link used beside Home section headings. */
export function SectionLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-2 rounded-full bg-feature-ink py-[9px] pr-3.5 pl-4 text-sm leading-5 font-bold text-white shadow-[0_2px_6px_-1px_rgba(10,15,31,0.18)] transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-px hover:shadow-[0_4px_10px_-2px_rgba(10,15,31,0.28)]"
    >
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 text-gold" />
    </Link>
  );
}

/**
 * A Home section heading: title, hairline, then an optional link. When the
 * title and link do not fit on one line (a narrow phone), the link wraps
 * under the title instead of running past the screen edge.
 */
export function SectionHeading({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
      <h2 id={id} className="text-xl leading-7 font-bold tracking-[-0.025em]">
        {title}
      </h2>
      <span aria-hidden="true" className="h-px min-w-0 flex-1" />
      {action}
    </div>
  );
}

function HighlightCard({
  icon: Icon,
  kicker,
  tone,
  person,
  name,
  detail,
  stat,
  unit,
  statTone,
  className,
}: {
  icon: LucideIcon;
  kicker: string;
  tone: "amber" | "teal";
  person: (PublicIdentity & Pick<LeaderboardProfile, "avatar_url">) | null;
  name?: string;
  detail?: string;
  stat: string;
  unit: string;
  statTone?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-[0_3px_10px_rgba(0,0,0,0.1)]",
        className,
      )}
    >
      <p
        className={cn(
          "flex items-center gap-1.5 text-[11px] leading-[14px] font-extrabold tracking-[0.08em]",
          tone === "amber" ? "text-warning" : "text-success",
        )}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        {kicker}
      </p>
      {person ? (
        <div className="flex min-w-0 items-center gap-2.5">
          <PersonAvatar
            name={primaryName(person)}
            avatarUrl={person.avatar_url}
            size={56}
            className={cn(
              "border-[2.5px] text-lg font-bold text-foreground",
              tone === "teal"
                ? "border-success"
                : kicker === "HOTTEST STREAK"
                  ? "border-streak"
                  : "border-gold",
            )}
          />
          <div className="min-w-0">
            <p className="truncate text-xl leading-[26px] font-bold">
              {name ?? primaryName(person)}
            </p>
            {detail && (
              <p className="truncate text-xs leading-4 font-medium text-muted-foreground">
                {detail}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="flex min-h-14 items-center text-sm text-muted-foreground">
          {detail}
        </p>
      )}
      <p className="mt-auto flex items-baseline gap-1.5 whitespace-nowrap">
        <span
          className={cn(
            "text-2xl leading-7 font-extrabold tracking-[-0.03em] tabular-nums",
            statTone,
          )}
        >
          {stat}
        </span>
        <span className="text-sm leading-5 font-bold text-muted-foreground">
          {unit}
        </span>
      </p>
    </div>
  );
}

function HighlightSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-[164px] rounded-2xl border border-border bg-card motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

/**
 * Home: this week's top caller, hottest win streak, biggest climber and the
 * signed-in user's own week, from the public rankings.
 */
export function LeaderboardHighlights() {
  const { isDemo } = useSession();
  const { user } = useMe();
  const points = useQuery(pointsLeaderboardQuery("weekly", null));
  const climbers = useQuery(climbersLeaderboardQuery("weekly", null));
  const streaks = useQuery(winStreakLeaderboardQuery());

  const top = points.data?.[0];
  const climber = climbers.data?.[0];
  const streak = streaks.data?.[0];
  const mine = points.data ? findMyStanding(points.data, user.id) : null;

  return (
    <section aria-labelledby="home-highlights-heading" className="space-y-3">
      <SectionHeading
        id="home-highlights-heading"
        title="Weekly Leaderboard highlights"
        action={<SectionLink href="/leaderboard">View leaderboard</SectionLink>}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_1px_268px]">
        {points.isPending ? (
          <HighlightSkeleton />
        ) : (
          <HighlightCard
            icon={Trophy}
            kicker="TOP CALLER"
            tone="amber"
            person={top ?? null}
            detail={top ? undefined : "No resolved calls yet this week."}
            stat={top ? formatPoints(top.points) : "–"}
            unit="pts"
          />
        )}
        {streaks.isPending ? (
          <HighlightSkeleton />
        ) : (
          <HighlightCard
            icon={Flame}
            kicker="HOTTEST STREAK"
            tone="amber"
            person={streak ?? null}
            detail={streak ? undefined : "No running win streaks yet."}
            stat={streak ? String(streak.current_streak) : "0"}
            unit="wins in a row"
          />
        )}
        {climbers.isPending ? (
          <HighlightSkeleton />
        ) : (
          <HighlightCard
            icon={TrendingUp}
            kicker="BIGGEST CLIMBER"
            tone="teal"
            person={climber ?? null}
            detail={climber ? undefined : "Nobody has moved up since Monday."}
            stat={climber ? `↑${climber.places_gained}` : "–"}
            unit="places"
            statTone="text-success"
          />
        )}
        <span
          aria-hidden="true"
          className="hidden w-px self-center bg-border lg:block lg:h-[123px]"
        />
        {isDemo ? (
          <div className="flex flex-col justify-center gap-3 rounded-2xl border border-dashed border-border bg-card p-5">
            <p className="flex items-center gap-1.5 text-[11px] leading-[14px] font-extrabold tracking-[0.08em] text-warning">
              <User aria-hidden="true" className="size-3.5" />
              YOUR WEEK
            </p>
            <p className="text-sm text-muted-foreground">
              Sign in to see where you rank this week.
            </p>
            <Link
              href={SIGN_IN_PATH}
              className="text-sm font-semibold text-brand-tint-foreground hover:underline"
            >
              Sign in
            </Link>
          </div>
        ) : points.isPending ? (
          <HighlightSkeleton />
        ) : (
          <HighlightCard
            icon={User}
            kicker="YOUR WEEK"
            tone="amber"
            person={{
              username: user.username,
              display_name: user.display_name,
              avatar_url: user.avatar_url,
            }}
            name="You"
            detail={
              !mine
                ? "No resolved calls this week"
                : mine.ahead
                  ? `${mine.ahead.gap.toLocaleString("en-US")} pts behind #${mine.ahead.rank}`
                  : "Leading the week"
            }
            stat={mine ? `#${mine.entry.rank}` : "–"}
            unit={mine ? `of ${rankedCount(mine.ranked)}` : "unranked"}
          />
        )}
      </div>
    </section>
  );
}
