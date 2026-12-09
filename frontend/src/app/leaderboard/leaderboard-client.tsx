"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Info,
  TrendingUp,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BadgeCircle } from "@/components/badge";
import { PersonAvatar } from "@/components/person-avatar";
import { SegmentedControl } from "@/components/segmented-control";
import { StreakFlame } from "@/components/streak-pill";
import { TopicMenu } from "@/components/topic-menu";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  BOARD_PERIODS,
  type BoardPeriod,
  type LeaderboardFilters,
  leaderboardFilters,
  leaderboardPath,
  pushFilterPath,
} from "@/lib/filter-paths";
import {
  findMyStanding,
  formatPoints,
  pointsPage,
  pointsTone,
  rankedCount,
} from "@/lib/points";
import { primaryName, secondaryName } from "@/lib/public-name";
import { useMe } from "@/lib/query/queries/auth";
import {
  badgeDefinitionsQuery,
  climbersLeaderboardQuery,
  myWinStreakQuery,
  pointsLeaderboardQuery,
  winStreakLeaderboardQuery,
} from "@/lib/query/queries/leaderboard";
import { portfolioQuery } from "@/lib/query/queries/portfolio";
import { useSession } from "@/lib/SessionProvider";
import { SIGN_IN_PATH } from "@/lib/sign-in-redirect";
import {
  easternDateKey,
  easternWeekLabel,
  formatCountdown,
  msUntilReset,
} from "@/lib/streak";
import type {
  BadgeDefinition,
  ClimberPeriod,
  PointsEntry,
  RankedProfile,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const PERIOD_LABELS: Record<BoardPeriod, string> = {
  weekly: "This week",
  monthly: "This month",
  all_time: "All time",
};

const CARD = "rounded-2xl border border-border bg-card text-card-foreground";

function podiumTitle(period: BoardPeriod) {
  if (period === "weekly") return "This week’s top callers";
  if (period === "monthly") return "This month’s top callers";
  return "All-time top callers";
}

function periodCaption(period: BoardPeriod) {
  if (period === "weekly") {
    return `${easternWeekLabel()} · resets Monday 12:00 AM ET`;
  }
  if (period === "monthly") {
    const [year, month] = easternDateKey().split("-").map(Number);
    const name = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(
      "en-US",
      { month: "long", timeZone: "UTC" },
    );
    const next = new Date(Date.UTC(year, month, 1)).toLocaleDateString(
      "en-US",
      { month: "short", day: "numeric", timeZone: "UTC" },
    );
    return `${name} · resets ${next} 12:00 AM ET`;
  }
  return "Every resolved market";
}

/** Minute-by-minute countdown to the period reset. */
function useResetCountdown(period: BoardPeriod) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  if (period === "all_time") return null;
  return formatCountdown(msUntilReset(period, now));
}

function Points({ value, size = "md" }: { value: number; size?: "sm" | "md" }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span
        className={cn(
          "font-bold tabular-nums",
          size === "md"
            ? "text-[15px] leading-5"
            : "text-sm leading-5 font-extrabold",
          pointsTone(value),
        )}
      >
        {formatPoints(value)}
      </span>
      <span
        className={cn(
          "text-muted-foreground",
          size === "md"
            ? "text-xs font-medium"
            : "text-[11px] leading-[14px] font-bold",
        )}
      >
        pts
      </span>
    </span>
  );
}

/**
 * Looks up the badges the server chose for each name (the equipped selection,
 * or the highest tier earned on each track) in the catalog Rewards uses, so
 * every board shows the same tier names and artwork.
 */
function useBadgeLookup(entries: readonly RankedProfile[] | undefined) {
  const shown = (entry: RankedProfile) =>
    entry.display_badges ?? Object.values(entry.equipped_badges);
  const { data: catalog } = useQuery({
    ...badgeDefinitionsQuery(),
    enabled: entries?.some((entry) => shown(entry).length > 0) ?? false,
  });
  return (entry: RankedProfile): BadgeDefinition[] =>
    shown(entry).flatMap(
      (id) => catalog?.find((badge) => badge.id === id) ?? [],
    );
}

/** The badges after a name in a list row. */
function NameBadges({ badges }: { badges: BadgeDefinition[] }) {
  return badges.map((badge) => (
    <BadgeCircle key={badge.id} badge={badge} size={20} />
  ));
}

const PODIUM = {
  1: {
    ring: "border-gold",
    block: "bg-gold text-foreground",
    height: "h-[120px]",
    avatar: 68,
    digit: "text-[44px] leading-[48px]",
  },
  2: {
    ring: "border-muted-foreground",
    block: "bg-border text-foreground",
    height: "h-[88px]",
    avatar: 56,
    digit: "text-4xl leading-10",
  },
  3: {
    ring: "border-brand-accent",
    block: "bg-brand-accent text-white",
    height: "h-[64px]",
    avatar: 56,
    digit: "text-4xl leading-10",
  },
} as const;

function YouLabel() {
  return (
    <span className="shrink-0 rounded-md bg-brand-accent px-1.5 text-[11px] leading-4 font-bold text-white">
      You
    </span>
  );
}

function PodiumPlace({
  entry,
  place,
  isYou,
  badges,
}: {
  entry: PointsEntry;
  place: 1 | 2 | 3;
  isYou: boolean;
  badges: BadgeDefinition[];
}) {
  const style = PODIUM[place];
  return (
    <div className="flex w-full max-w-[176px] min-w-0 flex-col items-center gap-1.5">
      {place === 1 && (
        <Crown aria-hidden="true" className="size-[22px] fill-gold text-gold" />
      )}
      <PersonAvatar
        name={primaryName(entry)}
        avatarUrl={entry.avatar_url}
        size={style.avatar}
        className={cn(
          "border-[3px] bg-card font-extrabold text-foreground",
          place === 1 ? "text-xl" : "text-base",
          style.ring,
        )}
      />
      <div
        className={cn(
          "flex max-w-full items-center gap-1",
          badges.length > 1 && "flex-col",
        )}
      >
        <span className="flex max-w-full min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm leading-5 font-bold">
            {primaryName(entry)}
          </span>
          {isYou && <YouLabel />}
        </span>
        {badges.length > 0 && (
          <div className="flex max-w-full flex-wrap items-center justify-center gap-1">
            <NameBadges badges={badges} />
          </div>
        )}
      </div>
      <Points value={entry.points} size="sm" />
      <div
        className={cn(
          "mt-1 flex w-full justify-center rounded-t-xl pt-3.5",
          style.block,
          style.height,
        )}
      >
        <span className={cn("font-extrabold tracking-[-0.03em]", style.digit)}>
          <span className="sr-only">Rank </span>
          {entry.rank}
        </span>
      </div>
    </div>
  );
}

function PointsRow({
  entry,
  isYou,
  tied,
  badges = [],
}: {
  entry: PointsEntry;
  isYou: boolean;
  tied: boolean;
  badges?: BadgeDefinition[];
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0",
        isYou ? "bg-brand-tint" : "bg-card",
      )}
    >
      <span className="w-9 shrink-0 text-sm font-bold text-muted-foreground tabular-nums">
        {tied ? `T-${entry.rank}` : entry.rank}
      </span>
      <PersonAvatar
        name={primaryName(entry)}
        avatarUrl={entry.avatar_url}
        size={36}
        className="font-semibold"
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm leading-5 font-semibold">
          <span className="truncate">{primaryName(entry)}</span>
          {isYou && <YouLabel />}
          <NameBadges badges={badges} />
        </p>
        {secondaryName(entry) && (
          <p className="truncate text-xs text-muted-foreground">
            {secondaryName(entry)}
          </p>
        )}
      </div>
      <Points value={entry.points} />
    </li>
  );
}

function PointsBoard({
  entries,
  userId,
  period,
}: {
  entries: PointsEntry[];
  userId: string | null;
  period: BoardPeriod;
}) {
  const countdown = useResetCountdown(period);
  // Pages slice the response already fetched for these filters; the parent
  // remounts the board, back on page one, when the period or topic changes.
  const [requested, setRequested] = useState(0);
  const ranking = useRef<HTMLElement>(null);
  const { page, pageCount, start, end, podium, rows, pinned } = pointsPage(
    entries,
    requested,
    userId,
  );
  const rankCounts = new Map<number, number>();
  for (const e of entries)
    rankCounts.set(e.rank, (rankCounts.get(e.rank) ?? 0) + 1);
  const tied = (e: PointsEntry) => (rankCounts.get(e.rank) ?? 0) > 1;
  const badgesFor = useBadgeLookup(entries);

  const goTo = (next: number) => {
    setRequested(next);
    requestAnimationFrame(() => {
      const section = ranking.current;
      if (!section) return;
      // Previous and Next only render where they lead somewhere, so the
      // button just pressed can disappear; keep focus on the one left.
      if (!section.contains(document.activeElement)) {
        section
          .querySelector<HTMLButtonElement>(
            "nav[aria-label='Ranking pages'] button",
          )
          ?.focus();
      }
      // Bring the top of the new page into view when the reader has scrolled
      // past it, as they have after reaching the controls below the list.
      if (section.getBoundingClientRect().top < 0) {
        section.scrollIntoView({ block: "start" });
      }
    });
  };

  const pinnedRow = pinned && (
    <ol aria-label="Your rank">
      <PointsRow
        entry={pinned.entry}
        isYou
        tied={tied(pinned.entry)}
        badges={badgesFor(pinned.entry)}
      />
    </ol>
  );
  const gap = pinned && pinned.between > 0 && (
    <p className="border-y border-border bg-muted py-1.5 pl-4 text-xs font-medium text-muted-foreground">
      {"··· "}
      {pinned.position === "below"
        ? `${pinned.between} more between #${entries[end - 1].rank} and you`
        : `${pinned.between} more between you and #${entries[start].rank}`}
    </p>
  );

  return (
    <div className="space-y-4">
      {page === 0 && (
        <section
          aria-labelledby="podium-heading"
          className={cn(CARD, "px-5 pt-5")}
        >
          <div className="flex items-center gap-2">
            <Trophy aria-hidden="true" className="size-[18px] text-warning" />
            <h2
              id="podium-heading"
              className="text-lg leading-6 font-extrabold tracking-[-0.02em]"
            >
              {podiumTitle(period)}
            </h2>
            <span aria-hidden="true" className="flex-1" />
            {countdown && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-feature-ink py-[5px] pr-3 pl-2.5 text-xs leading-4 font-bold text-white">
                <Clock aria-hidden="true" className="size-3" />
                Resets in {countdown}
              </span>
            )}
          </div>
          <div className="flex items-end justify-center gap-2 pt-3 sm:gap-3.5">
            {([2, 1, 3] as const).map((place) => {
              const entry = podium[place - 1];
              return (
                entry && (
                  <PodiumPlace
                    key={entry.id}
                    entry={entry}
                    place={place}
                    isYou={entry.id === userId}
                    badges={badgesFor(entry)}
                  />
                )
              );
            })}
          </div>
        </section>
      )}

      <section
        ref={ranking}
        aria-label="Points ranking"
        className="scroll-mt-20 overflow-hidden rounded-xl border border-border bg-card"
      >
        {rows.length > 0 && (
          <>
            <div className="flex items-center gap-2 border-b border-border bg-muted px-4 py-3 text-[11px] leading-[14px] font-semibold tracking-[0.04em] text-muted-foreground">
              <span className="w-9">RANK</span>
              <span className="flex-1">STUDENT</span>
              <span>POINTS</span>
            </div>
            {pinned?.position === "above" && (
              <>
                {pinnedRow}
                {gap}
              </>
            )}
            <ol>
              {rows.map((entry) => (
                <PointsRow
                  key={entry.id}
                  entry={entry}
                  isYou={entry.id === userId}
                  tied={tied(entry)}
                  badges={badgesFor(entry)}
                />
              ))}
            </ol>
            {pinned?.position === "below" && (
              <>
                {gap}
                {pinnedRow}
              </>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3">
          <p
            aria-live="polite"
            className="flex items-center gap-2 text-xs font-medium text-muted-foreground"
          >
            <Info aria-hidden="true" className="size-3.5" />
            Showing {end - start > 1 ? `${start + 1}–${end}` : end} of{" "}
            {rankedCount(entries.length)}
          </p>
          {pageCount > 1 && (
            <nav aria-label="Ranking pages" className="ml-auto flex gap-2">
              {page > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => goTo(page - 1)}
                >
                  <ChevronLeft aria-hidden="true" data-icon="inline-start" />
                  Previous
                </Button>
              )}
              {page < pageCount - 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => goTo(page + 1)}
                >
                  Next
                  <ChevronRight aria-hidden="true" data-icon="inline-end" />
                </Button>
              )}
            </nav>
          )}
        </div>
      </section>
    </div>
  );
}

function YourRankCard({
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

function TopClimbers({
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

function HotStreaks() {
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
