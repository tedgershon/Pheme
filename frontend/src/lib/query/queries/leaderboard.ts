import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { ClimberPeriod, RankingPeriod } from "@/lib/types";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

export const leaderboardQuery = (params?: { limit?: number }) =>
  queryOptions({
    queryKey: queryKeys.leaderboard(params),
    queryFn: () => api.getLeaderboard(params),
    staleTime: STALE.LEADERBOARD,
  });

export const pointsLeaderboardQuery = (
  period: RankingPeriod,
  category: string | null,
) =>
  queryOptions({
    queryKey: queryKeys.pointsLeaderboard(period, category),
    queryFn: ({ signal }) => api.getPointsLeaderboard(period, category, signal),
    staleTime: STALE.LEADERBOARD,
  });

export const climbersLeaderboardQuery = (
  period: ClimberPeriod,
  category: string | null,
) =>
  queryOptions({
    queryKey: queryKeys.climbersLeaderboard(period, category),
    queryFn: ({ signal }) =>
      api.getClimbersLeaderboard(period, category, signal),
    staleTime: STALE.LEADERBOARD,
  });

export const weeklyLeaderboardQuery = (limit?: number) =>
  queryOptions({
    queryKey: queryKeys.weeklyLeaderboard(limit),
    queryFn: () => api.getWeeklyLeaderboard(limit),
    staleTime: STALE.LEADERBOARD,
  });

export const winStreakLeaderboardQuery = () =>
  queryOptions({
    queryKey: queryKeys.winStreakLeaderboard,
    queryFn: ({ signal }) => api.getWinStreakLeaderboard(signal),
    staleTime: STALE.LEADERBOARD,
  });

export const myWinStreakQuery = () =>
  queryOptions({
    queryKey: queryKeys.myWinStreak,
    queryFn: ({ signal }) => api.getMyWinStreak(signal),
    staleTime: STALE.LEADERBOARD,
  });

export const badgeDefinitionsQuery = () =>
  queryOptions({
    queryKey: queryKeys.badgeDefinitions,
    queryFn: ({ signal }) => api.getBadgeDefinitions(signal),
    staleTime: STALE.REWARDS,
  });
