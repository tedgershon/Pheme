import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

export const portfolioQuery = () =>
  queryOptions({
    queryKey: queryKeys.portfolio.all,
    queryFn: ({ signal }) => api.getPortfolio({ signal }),
    staleTime: STALE.PORTFOLIO,
  });

export const transactionsPageQuery = (
  filters: api.TransactionFilterParams,
  window: { size: number; page: number },
) =>
  queryOptions({
    queryKey: queryKeys.portfolio.transactionsPage(filters, window),
    queryFn: async ({ signal }) => {
      const offset = window.page * window.size;
      const body = await api.getTransactionsPage(
        { ...filters, limit: window.size, offset },
        { signal },
      );
      if (!Array.isArray(body)) return body;
      // No total from an older API: a full page may have another after it.
      const more = body.length === window.size ? 1 : 0;
      return { rows: body, total: offset + body.length + more };
    },
    staleTime: STALE.TRANSACTIONS,
    // Keep the last rows on screen while a changed filter or page loads.
    placeholderData: (previous) => previous,
  });

export const proposedMarketsQuery = () =>
  queryOptions({
    queryKey: queryKeys.portfolio.proposedMarkets,
    queryFn: ({ signal }) => api.getMyProposedMarkets({ signal }),
    staleTime: STALE.PORTFOLIO,
  });
