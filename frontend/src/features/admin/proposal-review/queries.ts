import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { STALE } from "@/lib/query/staleTimes";

export const marketsForReviewQuery = () =>
  queryOptions({
    queryKey: queryKeys.markets.review,
    queryFn: () => api.getMarketsForReview(),
    staleTime: STALE.ADMIN,
  });
