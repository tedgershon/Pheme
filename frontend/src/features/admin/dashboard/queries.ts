import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";
import type { DashboardPeriod } from "@/lib/types";

export const adminStatsQuery = () =>
  queryOptions({
    queryKey: queryKeys.admin.stats,
    queryFn: () => api.getAdminStats(),
    staleTime: STALE.ADMIN,
  });

export const dashboardActivityQuery = (period: DashboardPeriod) =>
  queryOptions({
    queryKey: queryKeys.admin.dashboardActivity(period),
    queryFn: () => api.getDashboardActivity(period),
    staleTime: STALE.ADMIN,
  });

// Other admins and users move markets between queues; poll while the dashboard
// is open. Deadlines also schedule a refetch (see useQueueClock).
export const marketQueuesQuery = () =>
  queryOptions({
    queryKey: queryKeys.admin.marketQueues,
    queryFn: async ({ client, signal }) => {
      const queues = await api.getMarketQueues();
      // The queues endpoint applies due transitions. An activity request
      // already in flight can still return the pre-settlement numbers.
      if (!signal.aborted) {
        const activity = { queryKey: queryKeys.admin.dashboardActivities };
        await client.cancelQueries(activity);
        void client.invalidateQueries(activity);
      }
      return queues;
    },
    staleTime: STALE.ADMIN,
    refetchInterval: 60_000,
  });
