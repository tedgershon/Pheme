import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";

export const rewardsQuery = () =>
  queryOptions({
    queryKey: queryKeys.rewards,
    queryFn: () => api.getUserRewards(),
    staleTime: STALE.REWARDS,
  });

export const badgeDefinitionsQuery = () =>
  queryOptions({
    queryKey: queryKeys.badgeDefinitions,
    queryFn: ({ signal }) => api.getBadgeDefinitions(signal),
    staleTime: STALE.REWARDS,
  });
