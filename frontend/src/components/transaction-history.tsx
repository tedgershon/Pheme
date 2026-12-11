"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  ActiveFilters,
  FilterChips,
  FilterPopover,
} from "@/components/filter-popover";
import { TartanCoin } from "@/components/tartan-coin";
import { Card, CardContent } from "@/components/ui/card";
import { transactionsQuery } from "@/lib/query/queries/portfolio";
import type { TransactionCategory, TransactionType } from "@/lib/types";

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
  { value: "other", label: "Other" },
] as const;

/** Same wording as the API, which checks the range too. */
function dateRangeError({ start, end }: DateBounds) {
  return start && end && end < start
    ? "The end date must be on or after the start date."
    : null;
}

function formatDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function activeLabels({ category, start, end }: TransactionFilters) {
  return [
    ...CATEGORY_OPTIONS.filter(
      (option) => option.value === category && category !== "all",
    ).map((option) => option.label),
    ...(start ? [`from ${formatDay(start)}`] : []),
    ...(end ? [`to ${formatDay(end)}`] : []),
  ];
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
  // The API filters the whole ledger, not just the rows shown here.
  const { data, isPending, isPlaceholderData } = useQuery(
    transactionsQuery({
      ...(category === "all" ? {} : { category }),
      ...(start ? { start_date: start } : {}),
      ...(end ? { end_date: end } : {}),
    }),
  );
  const transactions = data
    ?.filter((t) => t.user_id === userId)
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
  const active = activeLabels(filters);

  return (
    <section id="transactions" className="space-y-3 scroll-mt-20">
      <div className="flex items-center gap-2">
        <h2 className="text-xl leading-7 font-bold tracking-[-0.025em]">
          Transaction History
        </h2>
        <FilterPopover
          title="Filter transactions"
          activeCount={active.length}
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
      <ActiveFilters
        labels={active}
        section="transactions"
        onClear={() => setFilters(DEFAULT_FILTERS)}
      />
      {!transactions || (isPlaceholderData && !transactions.length) ? (
        <output className="block text-sm text-muted-foreground">
          {isPending || isPlaceholderData
            ? "Loading transactions..."
            : "Transaction history is unavailable."}
        </output>
      ) : transactions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {active.length
            ? "No transactions match these filters."
            : "No transactions yet."}
        </p>
      ) : (
        <Card size="sm" className="!gap-0 !py-0">
          <CardContent className="divide-y divide-border !p-0">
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
    </section>
  );
}
