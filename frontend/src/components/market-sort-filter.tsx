"use client";

import { Popover } from "@base-ui/react/popover";
import {
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  ArrowUpDown,
  Calendar,
  CalendarArrowDown,
  CalendarArrowUp,
  ListFilter,
  type LucideIcon,
  Percent,
} from "lucide-react";
import { useRef, useState } from "react";
import { FILTER_POPUP_CLASS } from "@/components/filter-popover";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import type { MarketSort } from "@/lib/market-sort";
import { cn } from "@/lib/utils";

/** `icon` is a Lucide icon, or the text to draw in its place. */
const SORTS: Record<
  MarketSort,
  { label: string; order: string; icon: LucideIcon | string; tone?: string }
> = {
  "pool-high": {
    label: "Size",
    order: "largest pool first",
    icon: ArrowDownWideNarrow,
  },
  "pool-low": {
    label: "Size",
    order: "smallest pool first",
    icon: ArrowDownNarrowWide,
  },
  "closing-soon": {
    label: "Date",
    order: "soonest closing first",
    icon: CalendarArrowDown,
  },
  "closing-late": {
    label: "Date",
    order: "latest closing first",
    icon: CalendarArrowUp,
  },
  yes: {
    label: "Yes %",
    order: "highest Yes % first",
    icon: "Y%",
    tone: "text-success",
  },
  no: {
    label: "No %",
    order: "highest No % first",
    icon: "N%",
    tone: "text-danger",
  },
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

/** Draws every icon in the same box, so changing one moves nothing. */
function SortIcon({ icon: Icon }: { icon: LucideIcon | string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center"
    >
      {typeof Icon === "string" ? (
        <span className="text-[13px] leading-none font-extrabold tracking-[-0.06em]">
          {Icon}
        </span>
      ) : (
        <Icon strokeWidth={2.25} className="size-[18px]" />
      )}
    </span>
  );
}

/**
 * The Markets sort icon after the topic chips. A tile applies as soon as it is
 * pressed, and pressing it again reverses it, so the panel stays open. The
 * icon and the active tile show the order in effect; tooltips give the next
 * one. Clear returns to the listing's own order and leaves the topic alone.
 */
export function MarketSortFilter({
  value,
  onChange,
}: {
  value: MarketSort | null;
  onChange: (sort: MarketSort | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const firstTile = useRef<HTMLButtonElement>(null);
  const selected = value && SORTS[value];
  const name = selected ? `Sort markets: ${selected.order}` : "Sort markets";

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <IconTooltip label={name} disabled={open}>
        <Popover.Trigger
          aria-label={name}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-feature-ink text-white transition-[transform,background-color] duration-[120ms] ease-out hover:bg-feature-ink/85 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <SortIcon icon={selected ? selected.icon : ListFilter} />
        </Popover.Trigger>
      </IconTooltip>
      <Popover.Portal>
        <Popover.Positioner
          align="end"
          sideOffset={8}
          collisionPadding={16}
          className="z-50"
        >
          <Popover.Popup
            initialFocus={firstTile}
            className={cn(
              FILTER_POPUP_CLASS,
              "w-[min(18rem,calc(100vw-2rem))] space-y-2",
            )}
          >
            <div className="-mt-1.5 flex items-center justify-between gap-2">
              <Popover.Title className="text-sm font-semibold">
                Sort markets
              </Popover.Title>
              {/* Stays focusable, so pressing it does not drop the focus. */}
              <Button
                variant="ghost"
                size="sm"
                disabled={!value}
                focusableWhenDisabled
                className="-mr-2.5 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                onClick={() => onChange(null)}
              >
                Clear
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {TILES.map(({ label, icon, sorts }, i) => {
                const active = selected && sorts.includes(value);
                const next = sorts[value === sorts[0] ? 1 : 0];
                const action = `${active ? "Switch to" : "Sort by"} ${SORTS[next].order}`;
                return (
                  <IconTooltip key={label} label={action}>
                    <button
                      ref={i === 0 ? firstTile : undefined}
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
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
