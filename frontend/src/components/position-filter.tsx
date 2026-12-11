"use client";

import { History } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ActiveFilters,
  FilterChips,
  type FilterOption,
  FilterPopover,
  FilterSelect,
} from "@/components/filter-popover";
import { MARKET_SORT_ICONS } from "@/components/sort-icon";
import { CATEGORIES } from "@/lib/constants";
import {
  DEFAULT_POSITION_FILTERS,
  type PositionFilters,
  type PositionStatus,
  positionFilters,
  positionsPath,
  pushFilterPath,
} from "@/lib/filter-paths";
import {
  MARKET_SORT_LABELS,
  MARKET_SORTS,
  type MarketSort,
  marketSortFromParam,
} from "@/lib/market-sort";

const CATEGORY_OPTIONS = ["All", ...CATEGORIES].map((category) => ({
  value: category,
  label: category,
}));

const STATUS_OPTIONS: { value: PositionStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

const SORT_OPTIONS: FilterOption<MarketSort | "recent">[] = [
  { value: "recent", label: "Most recent bet first", icon: History },
  ...MARKET_SORTS.map((sort) => ({
    value: sort,
    label: MARKET_SORT_LABELS[sort],
    ...MARKET_SORT_ICONS[sort],
  })),
];

function activeLabels({ topic, status, sort }: PositionFilters) {
  return [
    topic,
    status === "all" ? null : `${status} markets`,
    sort && MARKET_SORT_LABELS[sort],
  ].filter((label) => label !== null);
}

/** The Positions filters in the page's URL. */
export function usePositionFilters() {
  const pathname = usePathname();
  const filters = positionFilters(useSearchParams());
  return {
    filters,
    activeCount: activeLabels(filters).length,
    apply: (changes: Partial<PositionFilters>) =>
      pushFilterPath(positionsPath(pathname, { ...filters, ...changes })),
  };
}

export function PositionFilter() {
  const { filters, activeCount, apply } = usePositionFilters();
  return (
    <FilterPopover
      title="Filter positions"
      activeCount={activeCount}
      onClear={() => apply(DEFAULT_POSITION_FILTERS)}
    >
      <FilterSelect
        label="Category"
        options={CATEGORY_OPTIONS}
        value={filters.topic ?? "All"}
        onChange={(topic) => apply({ topic: topic === "All" ? null : topic })}
      />
      <FilterChips
        label="Market status"
        options={STATUS_OPTIONS}
        value={filters.status}
        onChange={(status) => apply({ status })}
      />
      <FilterSelect
        label="Sort by"
        options={SORT_OPTIONS}
        value={filters.sort ?? "recent"}
        onChange={(sort) => apply({ sort: marketSortFromParam(sort) })}
      />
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
