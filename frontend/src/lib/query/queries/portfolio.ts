import { queryOptions } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { splitLookahead } from "@/lib/section-pages";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

export const portfolioQuery = () =>
  queryOptions({
    queryKey: queryKeys.portfolio.all,
    queryFn: ({ signal }) => api.getPortfolio({ signal }),
    staleTime: STALE.PORTFOLIO,
  });

/**
 * One page of the owner's ledger, newest first, with the filters applied by
 * the API before it pages. Asks for a row more than the page holds to learn
 * whether another page follows.
 */
export const transactionsPageQuery = (
  filters: api.TransactionFilterParams,
  window: { size: number; page: number },
) =>
  queryOptions({
    queryKey: queryKeys.portfolio.transactionsPage(filters, window),
    queryFn: async ({ signal }) =>
      splitLookahead(
        await api.getTransactions(
          {
            ...filters,
            limit: window.size + 1,
            offset: window.page * window.size,
          },
          { signal },
        ),
        window.size,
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
