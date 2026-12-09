"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Pencil, Wallet } from "lucide-react";
import Link from "next/link";
import { PersonAvatar } from "@/components/person-avatar";
import { PositionStakes } from "@/components/position-stakes";
import { ProfileBadges } from "@/components/profile-badges";
import { IdentityList } from "@/components/profile-identity";
import { ProfileStreaks } from "@/components/profile-streaks";
import { TartanCoin } from "@/components/tartan-coin";
import { buttonVariants } from "@/components/ui/button";
import { summarizePositions } from "@/lib/portfolio-positions";
import { primaryName } from "@/lib/public-name";
import { useMe } from "@/lib/query/queries/auth";
import { marketQuery } from "@/lib/query/queries/markets";
import { portfolioQuery } from "@/lib/query/queries/portfolio";

function ProfilePortfolio() {
  const { user } = useMe();
  const portfolio = useQuery(portfolioQuery());
  const positions =
    portfolio.data && summarizePositions(portfolio.data, user.id);
  const recent = positions?.slice(0, 3);
  const recentMarketIds = new Set(recent?.map((position) => position.marketId));
  // Fetch details for older responses and for the labels of recent multiple-choice stakes.
  const missingMarketIds =
    positions
      ?.filter(
        (position) =>
          position.status == null ||
          (recentMarketIds.has(position.marketId) &&
            (position.title == null ||
              [...position.stakes.values()].some((stake) => stake.optionId))),
      )
      .map((position) => position.marketId) ?? [];
  const marketDetails = useQueries({
    queries: missingMarketIds.map(marketQuery),
  });
  const marketsById = new Map(
    missingMarketIds.map((id, index) => [id, marketDetails[index]]),
  );
  const marketStatuses = positions?.map(
    (position) =>
      position.status ?? marketsById.get(position.marketId)?.data?.status,
  );
  const openCount = marketStatuses?.every((status) => status != null)
    ? marketStatuses.filter((status) => status !== "resolved").length
    : undefined;
  const positionsLoading =
    portfolio.isPending || marketDetails.some((market) => market.isPending);

  return (
    <section
      aria-labelledby="portfolio-heading"
      className="space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="portfolio-heading" className="text-sm font-semibold">
          Portfolio
        </h2>
        <Link
          href="/portfolio"
          className={buttonVariants({ variant: "outline", size: "xs" })}
        >
          <Wallet aria-hidden="true" />
          View portfolio
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-background p-3.5">
          <dt className="text-xs font-semibold text-muted-foreground">
            Tartan Coin balance
          </dt>
          <dd className="mt-1 flex items-center gap-2 text-2xl font-bold tabular-nums">
            <TartanCoin size={22} />
            {user.tartan_coin_balance.toLocaleString()}
          </dd>
        </div>
        <div className="rounded-xl bg-background p-3.5">
          <dt className="text-xs font-semibold text-muted-foreground">
            Open positions
          </dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">
            {openCount ?? (positionsLoading ? "…" : "Unavailable")}
          </dd>
        </div>
      </dl>
      <h3 className="text-sm font-semibold">Recent positions</h3>
      {recent?.length ? (
        <ul className="divide-y divide-border">
          {recent.map((position) => (
            <li
              key={position.marketId}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm"
            >
              <span className="min-w-0 break-words">
                {position.title ??
                  marketsById.get(position.marketId)?.data?.title ??
                  (marketsById.get(position.marketId)?.isPending
                    ? "Loading market…"
                    : "Market unavailable")}
              </span>
              <PositionStakes
                position={position}
                market={marketsById.get(position.marketId)?.data}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {positions
            ? "No positions yet."
            : portfolio.isPending
              ? "Loading positions…"
              : "Positions are unavailable."}
        </p>
      )}
    </section>
  );
}

export default function ProfilePage() {
  const { user } = useMe();
  return (
    <div className="mx-auto max-w-2xl space-y-4 pt-4 pb-10">
      <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
        Profile
      </h1>
      <section
        aria-label="Account details"
        className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"
      >
        <PersonAvatar
          name={primaryName(user)}
          avatarUrl={user.avatar_url}
          size={48}
          unoptimized
          className="text-base font-semibold"
        />
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-semibold">{primaryName(user)}</h2>
          <IdentityList
            username={user.username}
            andrewId={user.andrew_id}
            className="mt-1"
          />
        </div>
        <Link
          href="/profile/edit"
          className={buttonVariants({ variant: "outline", size: "xs" })}
        >
          <Pencil aria-hidden="true" />
          Edit profile
        </Link>
      </section>
      <ProfileStreaks />
      <ProfilePortfolio />
      <ProfileBadges />
    </div>
  );
}
