"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Clock3, TriangleAlert } from "lucide-react";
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
import { PANEL } from "./dashboard-stats";

const markets = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "market" : "markets"}`;

/**
 * The current time, re-read every 30 seconds and exactly when a wait crosses
 * its threshold. A deadline that can move a market between queues refetches
 * the counts a second after it passes, once the API has applied it.
 */
function useQueueClock(queues: MarketQueues | undefined, refetch: () => void) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!queues) return;
    const event = nextQueueEvent(queues, now);
    if (!event) return;
    const delay = event.at - Date.now() + (event.refetch ? 1_000 : 1);
    const id = setTimeout(
      () => {
        setNow(Date.now());
        if (event.refetch) refetch();
      },
      Math.min(Math.max(0, delay), 2 ** 31 - 1),
    );
    return () => clearTimeout(id);
  }, [queues, now, refetch]);

  return now;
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
          "inline-flex cursor-default items-center gap-1 self-start rounded-sm text-xs font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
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
  step: number;
  title: string;
  href: string;
  description: string;
  count?: number;
  timer: TimerIndicator | null;
}

function stages(queues: MarketQueues | undefined, now: number): Stage[] {
  const approval = queues?.awaiting_approval;
  const disputes = queues?.disputes_to_monitor;
  const resolution = queues?.awaiting_resolution;
  return [
    {
      step: 1,
      title: "Awaiting approval",
      href: "/admin/review",
      description: "Proposals to approve or deny",
      count: approval?.count,
      timer:
        approval?.count && approval.oldest_at
          ? waitIndicator("approval", approval.oldest_at, now)
          : null,
    },
    {
      step: 2,
      title: "Disputes to monitor",
      href: "/admin/disputes",
      description: "Dispute votes in progress (view-only)",
      count: disputes?.count,
      timer:
        disputes?.count && disputes.next_deadline_at
          ? disputeCountdown(disputes.next_deadline_at, now)
          : null,
    },
    {
      step: 3,
      title: "Awaiting admin resolution",
      href: "/admin/resolve",
      description: "Escalated votes that need a final call",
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
      <span className="text-3xl font-bold tabular-nums">
        {count.toLocaleString("en-US")}
      </span>
    );
  }
  if (pending) {
    return (
      <span className="flex h-9 items-center">
        <Spinner className="size-5" />
        <span className="sr-only">Loading count</span>
      </span>
    );
  }
  return (
    <span className="flex h-9 items-center text-sm text-muted-foreground">
      Count unavailable
    </span>
  );
}

/**
 * Approval, dispute monitoring and admin resolution as three linked stages
 * with current platform-wide counts, then the markets waiting on their
 * creators. Independent of the activity period.
 */
export function MarketQueuesGraphic() {
  const queues = useQuery(marketQueuesQuery());
  const { data, refetch } = queues;
  const now = useQueueClock(data, refetch);
  const creator = data?.awaiting_creator;

  return (
    <section
      aria-labelledby="dashboard-queues"
      className={cn(PANEL, "space-y-4")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="dashboard-queues" className="text-base font-semibold">
          Market queues
        </h2>
        <p className="text-xs text-muted-foreground">
          Current counts across the platform
        </p>
      </div>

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

      <ol className="grid gap-3 md:grid-cols-3">
        {stages(data, now).map((stage, index) => (
          <li
            key={stage.href}
            className="relative flex min-w-0 flex-col gap-2 rounded-xl border border-border p-4"
          >
            <Link
              href={stage.href}
              aria-label={
                stage.count === undefined
                  ? stage.title
                  : `${stage.title}: ${markets(stage.count)}`
              }
              className="group flex flex-col gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              <span className="text-xs font-medium text-muted-foreground">
                Step {stage.step}
              </span>
              <span className="font-semibold group-hover:underline">
                {stage.title}
              </span>
              <span className="flex items-baseline gap-1.5">
                <StageCount count={stage.count} pending={queues.isPending} />
                {stage.count !== undefined && (
                  <span className="text-sm text-muted-foreground">
                    {stage.count === 1 ? "market" : "markets"}
                  </span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">
                {stage.description}
              </span>
            </Link>
            {stage.timer && <QueueTimer indicator={stage.timer} />}
            {index < 2 && (
              <ChevronRight
                aria-hidden="true"
                className="absolute top-1/2 -right-3 z-10 hidden size-5 -translate-y-1/2 rounded-full bg-card text-muted-foreground md:block"
              />
            )}
          </li>
        ))}
      </ol>

      {/* Creator follow-up sits outside the admin decision totals. */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-sm">
        <span className="font-medium">Awaiting creator</span>
        <span className="tabular-nums text-muted-foreground">
          {creator
            ? markets(creator.count)
            : queues.isPending
              ? "Loading…"
              : "Count unavailable"}
        </span>
        {creator?.count && creator.oldest_at ? (
          <QueueTimer
            indicator={waitIndicator("creator", creator.oldest_at, now)}
          />
        ) : null}
        <span className="basis-full text-xs text-muted-foreground">
          Closed markets whose creator has not proposed an outcome or started a
          community vote.
        </span>
      </p>
    </section>
  );
}
