"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { resolutionMarketsQuery } from "@/features/resolution/queries";
import { ResolutionCard } from "@/features/resolution/resolution-card";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";

export default function ResolutionsPage() {
  const { user } = useMe();
  const { isDemo } = useSession();
  // refetchInterval replaces the old manual setInterval
  const { data: markets, isPending } = useQuery({
    ...resolutionMarketsQuery(),
    refetchInterval: 30_000,
  });

  return (
    <div className="space-y-6 pt-4 pb-10">
      <div className="space-y-1">
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Resolutions
        </h1>
        <p className="text-sm text-muted-foreground">
          Review proposed outcomes or vote. Winning voters share 4% of the pool
          when a community vote settles a market.
        </p>
      </div>

      {isPending ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-6" />
        </div>
      ) : !markets ? (
        <p role="alert" className="text-sm text-muted-foreground">
          Markets in resolution are unavailable.
        </p>
      ) : markets.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-14 text-center">
          <Clock
            aria-hidden="true"
            className="size-8 text-muted-foreground/60"
          />
          <h2 className="font-bold">Nothing to resolve right now</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            Markets show up here when an outcome is proposed or a vote opens.
            Check back after markets close.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {markets.map((m) => (
            <ResolutionCard
              key={m.id}
              market={m}
              userId={user.id}
              isDemo={isDemo}
            />
          ))}
        </div>
      )}
    </div>
  );
}
