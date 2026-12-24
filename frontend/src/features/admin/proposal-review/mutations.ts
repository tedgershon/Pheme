import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterAdminReview } from "@/lib/query/invalidators";
import type { ReviewMarketRequest } from "@/lib/types";

export function useReviewMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { marketId: string; body: ReviewMarketRequest }) =>
      api.reviewMarket(vars.marketId, vars.body),
    onSettled: () => invalidateAfterAdminReview(qc),
  });
}
