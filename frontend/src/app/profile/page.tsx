"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Pencil, Wallet } from "lucide-react";
import Link from "next/link";
import { PersonAvatar } from "@/components/person-avatar";
import { ProfileBadges } from "@/components/profile-badges";
import { ProfileStreaks } from "@/components/profile-streaks";
import { TartanCoin } from "@/components/tartan-coin";
import { buttonVariants } from "@/components/ui/button";
import { useMe } from "@/lib/query/queries/auth";
import { marketQuery } from "@/lib/query/queries/markets";
import { portfolioQuery } from "@/lib/query/queries/portfolio";

function ProfilePortfolio() {
  const { user } = useMe();
  const portfolio = useQuery(portfolioQuery());
  // The owner-only portfolio endpoint orders positions by placement time.
  const positions = portfolio.data?.filter((bet) => bet.user_id === user.id);
  // Older portfolio responses carry the market ID without its title or status.
  const missingMarketIds = [
    ...new Set(
      positions
        ?.filter(
          (bet, index) =>
            bet.market_status == null ||
            (index < 3 && bet.market_title == null),
        )
        .map((bet) => bet.market_id),
    ),
  ];
  const marketDetails = useQueries({
    queries: missingMarketIds.map(marketQuery),
  });
  const marketsById = new Map(
    missingMarketIds.map((id, index) => [id, marketDetails[index]]),
  );
  const marketStatuses = positions?.map(
    (bet) => bet.market_status ?? marketsById.get(bet.market_id)?.data?.status,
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
      {positions?.length ? (
        <ul className="divide-y divide-border">
          {positions.slice(0, 3).map((bet) => (
            <li
              key={bet.id}
              className="flex items-center justify-between gap-3 py-2 text-sm"
            >
              <span className="min-w-0 break-words">
                {bet.market_title ??
                  marketsById.get(bet.market_id)?.data?.title ??
                  (marketsById.get(bet.market_id)?.isPending
                    ? "Loading market…"
                    : "Market unavailable")}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-medium tabular-nums">
                <TartanCoin />
                {bet.amount.toLocaleString()}
              </span>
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
          name={user.display_name}
          avatarUrl={user.avatar_url}
          size={48}
          unoptimized
          className="text-base font-semibold"
        />
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-semibold">{user.display_name}</h2>
          <p className="text-sm text-muted-foreground">
            Andrew ID · {user.andrew_id}
          </p>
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
