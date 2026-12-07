"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ClipboardList,
  Clock3,
  Gavel,
  type LucideIcon,
  TriangleAlert,
  UserRound,
  Vote,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { IconTooltip } from "@/components/ui/tooltip";
import {
  disputeCountdown,
  nextQueueEvent,
  type TimerIndicator,
  waitIndicator,
} from "@/lib/admin-dashboard";
import { marketQueuesQuery } from "@/lib/query/queries/admin";
import type { MarketQueues } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DashboardRefreshError } from "./dashboard-refresh-error";
import { PANEL } from "./dashboard-stats";

const markets = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "market" : "markets"}`;

/**
 * The current time, re-read every 30 seconds and exactly when a wait crosses
 * its threshold. A deadline that can move a market between queues refetches
 * the counts when it passes; the API applies the transition before responding.
 */
function useQueueClock(
  queues: MarketQueues | undefined,
  receivedAt: number,
  refetch: () => void,
) {
  // Schedule server deadlines against elapsed client time, even if the
  // browser clock is ahead of the database clock.
  const offset = queues ? Date.parse(queues.generated_at) - receivedAt : 0;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!queues) return;
    let timeout: ReturnType<typeof setTimeout>;
    function schedule(snapshot: MarketQueues, since: number) {
      const event = nextQueueEvent(snapshot, since);
      if (!event) return;
      const delay = Math.max(0, event.at - (Date.now() + offset));
      timeout = setTimeout(
        () => {
          const current = Date.now();
          setNow(current);
          if (current + offset < event.at) {
            schedule(snapshot, since);
          } else if (event.refetch) {
            refetch();
          } else {
            // A sleeping tab can wake after both a threshold and a deadline.
            schedule(snapshot, event.at);
          }
        },
        Math.min(delay, 2 ** 31 - 1),
      );
    }
    schedule(queues, Date.parse(queues.generated_at));
    return () => clearTimeout(timeout);
  }, [queues, refetch, offset]);

  return Math.max(now, receivedAt) + offset;
}

/**
 * "Oldest 3d" or "Ends in 6h" with a clock. An overdue wait turns red and adds
 * a warning icon. The full timestamp and threshold show on hover and focus.
 */
function QueueTimer({ indicator }: { indicator: TimerIndicator }) {
  return (
    <IconTooltip label={indicator.detail}>
      {/* A button so keyboard focus can reveal the timestamp; it has no action. */}
      <button
        type="button"
        className={cn(
          "relative inline-flex cursor-default items-center gap-1 rounded-sm text-xs font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          indicator.overdue ? "text-danger" : "text-muted-foreground",
        )}
      >
        <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
        <span aria-hidden="true">{indicator.label}</span>
        {indicator.overdue && (
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span className="sr-only">{indicator.accessibleLabel}</span>
      </button>
    </IconTooltip>
  );
}

interface Stage {
  title: string;
  href: string;
  icon: LucideIcon;
  description?: string;
  count?: number;
  timer: TimerIndicator | null;
}

function stages(queues: MarketQueues | undefined, now: number): Stage[] {
  const approval = queues?.awaiting_approval;
  const disputes = queues?.disputes_to_monitor;
  const resolution = queues?.awaiting_resolution;
  return [
    {
      title: "Review proposals",
      href: "/admin/review",
      icon: ClipboardList,
      count: approval?.count,
      timer:
        approval?.count && approval.oldest_at
          ? waitIndicator("approval", approval.oldest_at, now)
          : null,
    },
    {
      title: "Creator follow-up",
      href: "/admin/creator-follow-up",
      icon: UserRound,
      count: queues?.creator_follow_up?.count,
      timer: queues?.creator_follow_up?.oldest_at
        ? waitIndicator("creator", queues.creator_follow_up.oldest_at, now)
        : null,
    },
    {
      title: "Monitor disputes",
      href: "/admin/disputes?status=disputed",
      icon: Vote,
      description: "View only",
      count: disputes?.count,
      timer:
        disputes?.count && disputes.next_deadline_at
          ? disputeCountdown(disputes.next_deadline_at, now)
          : null,
    },
    {
      title: "Resolve markets",
      href: "/admin/resolve",
      icon: Gavel,
      count: resolution?.count,
      timer:
        resolution?.count && resolution.oldest_at
          ? waitIndicator("resolution", resolution.oldest_at, now)
          : null,
    },
  ];
}

function StageCount({ count, pending }: { count?: number; pending: boolean }) {
  if (count !== undefined) {
    return (
      <span
        className={cn(
          "text-3xl leading-none tracking-tight tabular-nums",
          count === 0 ? "text-muted-foreground" : "font-semibold",
        )}
      >
        {count.toLocaleString("en-US")}
      </span>
    );
  }
  if (pending) {
    return (
      <span className="inline-flex items-center">
        <Spinner className="size-5" />
        <span className="sr-only">Loading count</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center text-sm text-muted-foreground">
      Count unavailable
    </span>
  );
}

export function MarketQueueLinks() {
  const queues = useQuery(marketQueuesQuery());
  const { data, refetch } = queues;
  const now = useQueueClock(data, queues.dataUpdatedAt, refetch);

  return (
    <section
      aria-labelledby="dashboard-queues"
      className={cn(PANEL, "space-y-4")}
    >
      <h2 id="dashboard-queues" className="text-base font-semibold">
        Market queues
      </h2>

      {queues.isRefetchError && data && (
        <DashboardRefreshError
          label="queue counts"
          generatedAt={data.generated_at}
          onRetry={refetch}
        />
      )}
      {queues.isError && !data && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            Queue counts are unavailable.
          </p>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      <ul className="grid gap-2 min-[360px]:grid-cols-2 lg:grid-cols-4">
        {stages(data, now).map((stage) => (
          <li
            key={stage.href}
            className="relative flex min-w-0 flex-col items-start gap-2 rounded-xl border border-border px-3 py-3 transition-colors hover:bg-muted/40 sm:px-4"
          >
            <Link
              href={stage.href}
              aria-label={
                stage.count === undefined
                  ? stage.title
                  : `${stage.title}: ${markets(stage.count)}`
              }
              aria-describedby={
                stage.description ? "monitor-disputes-note" : undefined
              }
              className="group grid w-full gap-2 after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
            >
              <span className="flex min-h-8 items-center justify-between gap-2">
                <StageCount count={stage.count} pending={queues.isPending} />
                <stage.icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </span>
              <span className="text-sm font-semibold group-hover:underline">
                {stage.title}
              </span>
            </Link>
            {stage.description && (
              <span
                id="monitor-disputes-note"
                className="text-xs text-muted-foreground"
              >
                {stage.description}
              </span>
            )}
            {stage.timer && <QueueTimer indicator={stage.timer} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
