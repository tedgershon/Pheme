"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { FilterChips, FilterPopover } from "@/components/filter-popover";
import { SectionPager, useSectionView } from "@/components/section-pager";
import { TartanCoin } from "@/components/tartan-coin";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { transactionsPageQuery } from "@/lib/query/queries/portfolio";
import {
  PREVIEW_SIZE,
  pageWindow,
  TRANSACTIONS_PAGE_SIZE,
} from "@/lib/section-pages";
import type { TransactionCategory, TransactionType } from "@/lib/types";
import { cn } from "@/lib/utils";

const TX_LABELS: Partial<Record<string, string>> = {
  initial_grant: "Initial Grant",
  bet_placement: "Bet Placed",
  payout: "Payout",
  daily_claim: "Daily Claim",
  resolution_vote_reward: "Voter Reward",
  refund: "Refund",
} satisfies Record<TransactionType, string>;

/** YYYY-MM-DD in New York, or "" for no bound. Both days are included. */
interface DateBounds {
  start: string;
  end: string;
}

interface TransactionFilters extends DateBounds {
  category: TransactionCategory | "all";
}

const DEFAULT_FILTERS: TransactionFilters = {
  category: "all",
  start: "",
  end: "",
};

const CATEGORY_OPTIONS = [
  { value: "all", label: "All" },
  { value: "claims", label: "Claims" },
  { value: "markets", label: "Markets" },
  { value: "resolutions", label: "Resolutions" },
] as const;

/** Same wording as the API, which checks the range too. */
function dateRangeError({ start, end }: DateBounds) {
  return start && end && end < start
    ? "The end date must be on or after the start date."
    : null;
}

/**
 * Optional first and last days. A range applies once both dates are complete
 * and in order, so the list does not follow a date while it is being typed.
 */
function DateRange({
  start,
  end,
  onChange,
}: DateBounds & { onChange: (range: DateBounds) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<DateBounds>({ start, end });
  const [error, setError] = useState<string | null>(null);

  function change(field: keyof DateBounds, input: HTMLInputElement) {
    const next = { ...draft, [field]: input.value };
    setDraft(next);
    // Invalid while a date is partly filled in, or its year is (0002 for 2026).
    const unfinished = input
      .closest("fieldset")
      ?.querySelector("input:invalid");
    const problem = unfinished ? null : dateRangeError(next);
    setError(problem);
    if (!unfinished && !problem) onChange(next);
  }

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-sm font-medium">Dates</legend>
      {(["start", "end"] as const).map((field) => (
        <div key={field} className="flex items-center gap-3">
          <label htmlFor={`${id}-${field}`} className="w-10 shrink-0 text-sm">
            {field === "start" ? "From" : "To"}
          </label>
          <input
            id={`${id}-${field}`}
            type="date"
            min="2000-01-01"
            // Keeps the year to four digits.
            max="9999-12-31"
            value={draft[field]}
            onChange={(e) => change(field, e.target)}
            className="h-9 w-full min-w-0 rounded-lg border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Eastern Time. Both days are included.
      </p>
    </fieldset>
  );
}

export function TransactionHistory({
  userId,
  marketTitles,
}: {
  userId: string;
  /** Titles by market ID, for a transaction that carries none. */
  marketTitles: Map<string, string | null | undefined>;
}) {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const { category, start, end } = filters;
  const section = useRef<HTMLElement>(null);
  const listId = useId();
  // Changing a filter goes back to the first page; the preview stays put.
  const { view, goTo, toggle } = useSectionView(JSON.stringify(filters));
  // The API filters and orders the whole ledger (newest first, then by ID)
  // before it pages, so every entry is on exactly one page.
  const { data, isPending, isPlaceholderData, isError, refetch, isFetching } =
    useQuery(
      transactionsPageQuery(
        {
          ...(category === "all" ? {} : { category }),
          ...(start ? { start_date: start } : {}),
          ...(end ? { end_date: end } : {}),
        },
        pageWindow(view, TRANSACTIONS_PAGE_SIZE),
      ),
    );
  const transactions = data?.rows.filter((t) => t.user_id === userId);
  // From the last page shown while the next loads, so the controls (and the
  // focus on them) stay put; `busy` holds them until it arrives.
  const total = data?.total ?? 0;
  const activeCount = [category !== "all", start, end].filter(Boolean).length;
  // A later page that fails to load says so, apart from the end of history.
  const pageFailed = isError && view.expanded && view.page > 0;
  const canExpand =
    total > PREVIEW_SIZE || (view.expanded && isPlaceholderData);

  return (
    <section ref={section} id="transactions" className="space-y-3 scroll-mt-20">
      <div className="flex items-center gap-2">
        <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
          Transaction History
        </h2>
        <FilterPopover
          title="Filter transactions"
          activeCount={activeCount}
          onClear={() => setFilters(DEFAULT_FILTERS)}
        >
          <FilterChips
            label="Type"
            options={CATEGORY_OPTIONS}
            value={category}
            onChange={(next) => setFilters({ ...filters, category: next })}
          />
          <DateRange
            start={start}
            end={end}
            onChange={(range) => setFilters({ ...filters, ...range })}
          />
        </FilterPopover>
      </div>
      {pageFailed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
        >
          Page {view.page + 1} of your transactions could not load.
          <Button
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </div>
      ) : !transactions || (isPlaceholderData && !transactions.length) ? (
        <output className="block text-sm text-muted-foreground">
          {isPending || isPlaceholderData
            ? "Loading transactions..."
            : "Transaction history is unavailable."}
        </output>
      ) : transactions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {view.page > 0
            ? "No more transactions."
            : activeCount
              ? "No transactions match these filters."
              : "No transactions yet."}
        </p>
      ) : (
        <Card
          size="sm"
          className={cn(
            "!gap-0 !py-0 transition-opacity",
            isPlaceholderData && "opacity-60",
          )}
          aria-busy={isPlaceholderData}
        >
          <CardContent id={listId} className="divide-y divide-border !p-0">
            {transactions.map((tx) => {
              const isPositive = tx.amount > 0;
              return (
                <div
                  key={tx.id}
                  className="flex items-center justify-between px-4 py-2"
                >
                  <div>
                    <p className="text-sm font-medium">
                      {TX_LABELS[tx.transaction_type] ?? "Other"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tx.market_id
                        ? (tx.market_title ??
                          marketTitles.get(tx.market_id) ??
                          "Market details unavailable")
                        : "Account"}
                      {" · "}
                      {/* Eastern, like the date filter. */}
                      {new Date(tx.created_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        timeZone: "America/New_York",
                      })}
                    </p>
                  </div>
                  <span
                    className={`flex items-center gap-0.5 text-sm font-semibold ${isPositive ? "text-success" : "text-danger"}`}
                  >
                    {isPositive ? "+" : ""}
                    <TartanCoin size={14} />
                    {Math.abs(tx.amount).toLocaleString()}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
      {(transactions || (isError && view.expanded)) && (
        <SectionPager
          noun="transactions"
          listId={listId}
          section={section}
          view={view}
          // Show less stays reachable from a page that failed to load.
          canExpand={canExpand || isError}
          pageCount={Math.max(
            view.page + 1,
            Math.ceil(total / TRANSACTIONS_PAGE_SIZE),
          )}
          busy={isPlaceholderData}
          onToggle={toggle}
          onPage={goTo}
        />
      )}
    </section>
  );
}
