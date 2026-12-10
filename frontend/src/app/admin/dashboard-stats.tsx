"use client";

import { useQuery } from "@tanstack/react-query";
import { UserCog } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SegmentedControl } from "@/components/segmented-control";
import { TartanCoin } from "@/components/tartan-coin";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  DASHBOARD_PERIOD_LABELS,
  DASHBOARD_PERIODS,
} from "@/lib/admin-dashboard";
import { dashboardActivityQuery } from "@/lib/query/queries/admin";
import type { DashboardPeriod } from "@/lib/types";
import { cn } from "@/lib/utils";

import { DashboardRefreshError } from "./dashboard-refresh-error";

// Slimmer padding on phones leaves the period selector room at 320px.
export const PANEL =
  "rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5";

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, word: string) =>
  `${count(n)} ${word}${n === 1 ? "" : "s"}`;

interface Segment {
  name: string;
  value: number;
  /** Background class for the segment and its key dot. */
  tone: string;
}

/**
 * Two counts as labeled text above a split bar shaped like the market YES/NO
 * bar. The text carries the numbers, so the bar itself is decorative.
 */
function SplitBar({ segments }: { segments: [Segment, Segment] }) {
  const total = segments[0].value + segments[1].value;
  return (
    <div className="space-y-1.5">
      <p className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-sm tabular-nums">
        {segments.map((segment) => (
          <span key={segment.name} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", segment.tone)}
            />
            <span className="text-muted-foreground">{segment.name}</span>
            <span className="font-semibold">{count(segment.value)}</span>
          </span>
        ))}
      </p>
      <div aria-hidden="true" className="flex h-2 gap-1">
        {total > 0 ? (
          segments.map((segment) =>
            segment.value > 0 ? (
              <span
                key={segment.name}
                className={cn(
                  "rounded-full transition-[flex-grow] duration-300 ease-out",
                  segment.tone,
                )}
                style={{ flexGrow: segment.value }}
              />
            ) : null,
          )
        ) : (
          <span className="flex-1 rounded-full bg-muted" />
        )}
      </div>
    </div>
  );
}

function PanelStatus({
  pending,
  label,
  onRetry,
}: {
  pending: boolean;
  label: string;
  onRetry: () => void;
}) {
  if (pending) {
    return (
      <output className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        Loading {label}…
      </output>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 py-6">
      <p role="alert" className="text-sm text-destructive">
        {label[0].toUpperCase() + label.slice(1)} are unavailable.
      </p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function UsersPanel({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  // User totals ignore the period, so this shares the default weekly result.
  const activity = useQuery(dashboardActivityQuery("weekly"));
  const users = activity.data?.users;

  return (
    <section
      aria-labelledby="dashboard-users"
      className={cn(PANEL, "space-y-4")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dashboard-users" className="text-base font-semibold">
          Users
        </h2>
        {isSuperAdmin && (
          <Link
            href="/admin/users"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <UserCog aria-hidden="true" />
            Manage User Roles
          </Link>
        )}
      </div>
      {activity.isRefetchError && activity.data && (
        <DashboardRefreshError
          label="user statistics"
          generatedAt={activity.data.generated_at}
          onRetry={activity.refetch}
        />
      )}
      {users ? (
        <>
          <p className="flex items-baseline gap-2">
            <span className="text-3xl font-bold tabular-nums">
              {count(users.total)}
            </span>
            <span className="text-sm text-muted-foreground">
              {users.total === 1 ? "account" : "accounts"}
            </span>
          </p>
          <SplitBar
            segments={[
              { name: "Users", value: users.users, tone: "bg-primary" },
              {
                name: "Admins",
                value: users.admins,
                tone: "bg-sky-700 dark:bg-sky-400",
              },
            ]}
          />
        </>
      ) : (
        <PanelStatus
          pending={activity.isPending}
          label="user statistics"
          onRetry={() => activity.refetch()}
        />
      )}
    </section>
  );
}

function Stat({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-3">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </div>
  );
}

function ActivityPanel() {
  const [period, setPeriod] = useState<DashboardPeriod>("weekly");
  const activity = useQuery(dashboardActivityQuery(period));
  const data = activity.data;
  const inPeriod =
    period === "all_time"
      ? "in total"
      : DASHBOARD_PERIOD_LABELS[period].toLowerCase();

  return (
    <section
      aria-labelledby="dashboard-activity"
      className={cn(PANEL, "space-y-5")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dashboard-activity" className="text-base font-semibold">
          Platform activity
        </h2>
        <SegmentedControl
          label="Activity period"
          options={DASHBOARD_PERIODS}
          value={period}
          onChange={setPeriod}
          renderLabel={(p) => DASHBOARD_PERIOD_LABELS[p]}
          tone="brand"
        />
      </div>

      {activity.isRefetchError && data && (
        <DashboardRefreshError
          label="activity statistics"
          generatedAt={data.generated_at}
          onRetry={activity.refetch}
        />
      )}
      {data ? (
        <div className="grid gap-6 md:grid-cols-3">
          <Stat title="Total markets">
            <p className="text-3xl font-bold tabular-nums">
              {count(data.markets.total)}
            </p>
            <SplitBar
              segments={[
                {
                  name: "Open now",
                  value: data.markets.open_now,
                  tone: "bg-success",
                },
                {
                  name: "Closed",
                  value: data.markets.closed_in_period,
                  tone: "bg-muted-foreground",
                },
              ]}
            />
          </Stat>

          <Stat title="Total bets">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-3xl font-bold tabular-nums">
                {count(data.bets.total)}
              </span>
              <span className="text-sm text-muted-foreground">
                {data.bets.total === 1 ? "bet" : "bets"} ·{" "}
                {plural(data.bets.bettors, "bettor")}
              </span>
            </p>
            <SplitBar
              segments={[
                { name: "Active", value: data.bets.active, tone: "bg-primary" },
                {
                  name: "Past",
                  value: data.bets.past,
                  tone: "bg-muted-foreground",
                },
              ]}
            />
          </Stat>

          <Stat title="Total Tartan Coins traded">
            <p className="flex items-center gap-2 text-3xl font-bold tabular-nums">
              <TartanCoin size={28} />
              {count(data.tartan_coins_traded)}
            </p>
            <p className="text-sm text-muted-foreground">
              Staked on bets {inPeriod}
            </p>
          </Stat>
        </div>
      ) : (
        <PanelStatus
          pending={activity.isPending}
          label="activity statistics"
          onRetry={() => activity.refetch()}
        />
      )}
    </section>
  );
}

/** Users, then platform activity for a leaderboard period. */
export function DashboardStats({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]">
      <UsersPanel isSuperAdmin={isSuperAdmin} />
      <ActivityPanel />
    </div>
  );
}
