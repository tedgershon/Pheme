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
    queryFn: ({ signal }) =>
      api.getTransactionsPage(
        { ...filters, limit: window.size, offset: window.page * window.size },
        { signal },
      ),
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
