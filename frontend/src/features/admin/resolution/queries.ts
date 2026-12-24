import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";

export const adminReviewQueueQuery = () =>
  queryOptions({
    queryKey: queryKeys.admin.reviewQueue,
    queryFn: () => api.getAdminReviewQueue(),
    staleTime: STALE.ADMIN,
  });

export const adminDisputeCasesQuery = (params: api.AdminDisputeCaseParams) =>
  queryOptions({
    queryKey: queryKeys.admin.disputeCasePage(params),
    queryFn: () => api.getAdminDisputeCases(params),
    staleTime: STALE.ADMIN,
    placeholderData: (previous) => previous,
  });

export const creatorFollowUpQuery = (offset: number, limit: number) =>
  queryOptions({
    queryKey: queryKeys.admin.creatorFollowUp(offset, limit),
    queryFn: () => api.getCreatorFollowUp(offset, limit),
    staleTime: STALE.ADMIN,
    refetchInterval: 60_000,
  });
