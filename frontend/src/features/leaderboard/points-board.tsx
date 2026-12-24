"use client";

import { Clock, Crown, Info, Trophy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PageNumbers } from "@/components/page-numbers";
import { PersonAvatar } from "@/features/profile/person-avatar";
import { primaryName, secondaryName } from "@/features/profile/public-name";
import type { BoardPeriod } from "@/lib/filter-paths";
import type { BadgeDefinition, PointsEntry } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatPoints, pointsPage, pointsTone, rankedCount } from "./points";
import { CARD, NameBadges, useBadgeLookup } from "./ranking-parts";
import { formatCountdown, msUntilReset, podiumTitle } from "./ranking-period";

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

export function PointsBoard({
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
          <PageNumbers
            label="Ranking pages"
            page={page}
            count={pageCount}
            onPage={goTo}
          />
          <p
            aria-live="polite"
            className="ml-auto flex items-center gap-2 text-xs font-medium text-muted-foreground"
          >
            <Info aria-hidden="true" className="size-3.5" />
            Showing {end - start > 1 ? `${start + 1}–${end}` : end} of{" "}
            {rankedCount(entries.length)}
          </p>
        </div>
      </section>
    </div>
  );
}
