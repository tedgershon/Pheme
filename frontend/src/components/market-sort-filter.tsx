"use client";

import {
  ArrowUpDown,
  Calendar,
  ListFilter,
  type LucideIcon,
  Percent,
} from "lucide-react";
import { FilterPopover } from "@/components/filter-popover";
import { MARKET_SORT_ICONS, SortIcon } from "@/components/sort-icon";
import { IconTooltip } from "@/components/ui/tooltip";
import type { MarketSort } from "@/lib/market-sort";
import { cn } from "@/lib/utils";

const SORTS: Record<MarketSort, { label: string; order: string }> = {
  "pool-high": { label: "Size", order: "largest pool first" },
  "pool-low": { label: "Size", order: "smallest pool first" },
  "closing-soon": { label: "Date", order: "soonest closing first" },
  "closing-late": { label: "Date", order: "latest closing first" },
  yes: { label: "Yes %", order: "highest Yes % first" },
  no: { label: "No %", order: "highest No % first" },
};

/** Each tile starts at its first order and alternates with its second. */
const TILES: {
  label: string;
  icon: LucideIcon;
  sorts: [MarketSort, MarketSort];
}[] = [
  { label: "Size", icon: ArrowUpDown, sorts: ["pool-high", "pool-low"] },
  { label: "Date", icon: Calendar, sorts: ["closing-soon", "closing-late"] },
  { label: "Yes / No", icon: Percent, sorts: ["yes", "no"] },
];

/**
 * The Markets sort icon after the topic chips. Pressing a tile applies it, and
 * pressing it again reverses it. The icon and the active tile show the order
 * in effect; tooltips give the next one. Clear returns to the listing's own
 * order and leaves the topic alone.
 */
export function MarketSortFilter({
  value,
  onChange,
}: {
  value: MarketSort | null;
  onChange: (sort: MarketSort | null) => void;
}) {
  const selected = value && { ...SORTS[value], ...MARKET_SORT_ICONS[value] };
  return (
    <FilterPopover
      title="Sort markets"
      name={selected ? `Sort markets: ${selected.order}` : undefined}
      icon={selected ? selected.icon : ListFilter}
      canClear={value !== null}
      onClear={() => onChange(null)}
      align="end"
    >
      <div className="grid grid-cols-3 gap-2">
        {TILES.map(({ label, icon, sorts }) => {
          const active = selected && sorts.includes(value);
          const next = sorts[value === sorts[0] ? 1 : 0];
          const action = `${active ? "Switch to" : "Sort by"} ${SORTS[next].order}`;
          return (
            <IconTooltip key={label} label={action}>
              <button
                type="button"
                aria-label={
                  active ? `${selected.label}, ${selected.order}` : label
                }
                aria-description={action}
                aria-pressed={Boolean(active)}
                onClick={() => onChange(next)}
                className={cn(
                  "flex h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border text-sm leading-5 font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  active
                    ? "border-feature-ink bg-feature-ink/10 inset-ring inset-ring-feature-ink hover:bg-feature-ink/15"
                    : "border-border bg-card text-foreground hover:border-foreground/25 hover:bg-muted",
                  active && selected.tone,
                )}
              >
                <SortIcon icon={active ? selected.icon : icon} />
                {active ? selected.label : label}
              </button>
            </IconTooltip>
          );
        })}
      </div>
    </FilterPopover>
  );
}
