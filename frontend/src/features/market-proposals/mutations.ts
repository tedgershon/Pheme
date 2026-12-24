import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterMarketCreate } from "@/lib/query/invalidators";
import type { CreateMarketRequest } from "@/lib/types";

export function useCreateMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: CreateMarketRequest) => api.createMarket(req),
    onSettled: () => invalidateAfterMarketCreate(qc),
  });
}
