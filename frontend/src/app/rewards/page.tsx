"use client";

import { useQuery } from "@tanstack/react-query";
import { Spinner } from "@/components/ui/spinner";
import { rewardsQuery } from "@/features/rewards/queries";
import { RewardsProgress } from "@/features/rewards/rewards-progress";
import { useMe } from "@/lib/query/queries/auth";

export default function RewardsPage() {
  const { user } = useMe();
  const { data, isLoading } = useQuery(rewardsQuery());

  return (
    <div className="space-y-4 pt-4 pb-10">
      <section className="space-y-1">
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Rewards
        </h1>
        <p className="text-sm text-muted-foreground">
          Level up your badges and choose which ones appear on the leaderboard
        </p>
      </section>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner className="size-6" />
        </div>
      ) : data ? (
        <RewardsProgress tracks={data.tracks} equipped={user.equipped_badges} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Failed to load rewards data.
        </p>
      )}
    </div>
  );
}
