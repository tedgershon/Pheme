"use client";

import { usePathname, useSearchParams } from "next/navigation";
import {
  ActiveFilters,
  FilterChips,
  FilterPopover,
  SortSelect,
  TopicChips,
} from "@/components/filter-popover";
import {
  DEFAULT_POSITION_FILTERS,
  type PositionFilters,
  type PositionStatus,
  positionFilters,
  positionsPath,
  pushFilterPath,
} from "@/lib/filter-paths";
import { MARKET_SORT_LABELS } from "@/lib/market-sort";

const STATUS_OPTIONS: { value: PositionStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

function activeLabels({ topic, status, sort }: PositionFilters) {
  return [
    topic,
    status === "all"
      ? null
      : `${status === "open" ? "Open" : "Closed"} positions`,
    sort && MARKET_SORT_LABELS[sort],
  ].filter((label) => label !== null);
}

/**
 * The Positions filters in the page's URL, which Profile and Portfolio share
 * so a link between them can carry the choice.
 */
export function usePositionFilters() {
  const pathname = usePathname();
  const filters = positionFilters(useSearchParams());
  return {
    filters,
    activeCount: activeLabels(filters).length,
    apply: (next: PositionFilters) =>
      pushFilterPath(positionsPath(pathname, next)),
  };
}

export function PositionFilter() {
  const { filters, activeCount, apply } = usePositionFilters();
  return (
    <FilterPopover
      label="Filter positions"
      value={filters}
      defaults={DEFAULT_POSITION_FILTERS}
      activeCount={activeCount}
      onApply={apply}
    >
      {(draft, update) => (
        <>
          <TopicChips
            value={draft.topic}
            onChange={(topic) => update({ topic })}
          />
          <FilterChips
            label="Position status"
            options={STATUS_OPTIONS}
            value={draft.status}
            onChange={(status) => update({ status })}
          />
          <SortSelect
            value={draft.sort}
            onChange={(sort) => update({ sort })}
            defaultLabel="Most recent bet first"
          />
        </>
      )}
    </FilterPopover>
  );
}

export function ActivePositionFilters() {
  const { filters, apply } = usePositionFilters();
  return (
    <ActiveFilters
      labels={activeLabels(filters)}
      section="positions"
      onClear={() => apply(DEFAULT_POSITION_FILTERS)}
    />
  );
}
