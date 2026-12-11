"use client";

import { Popover } from "@base-ui/react/popover";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CircleCheck,
  CircleX,
  type LucideIcon,
  SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import { FILTER_POPUP_CLASS } from "@/components/filter-popover";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { MARKET_SORTS, type MarketSort } from "@/lib/market-sort";
import { cn } from "@/lib/utils";

const OPTIONS: Record<
  MarketSort,
  { label: string; detail: string; icon: LucideIcon; tone: string }
> = {
  "pool-low": {
    label: "Size",
    detail: "low to high",
    icon: ArrowUp,
    tone: "text-success",
  },
  "pool-high": {
    label: "Size",
    detail: "high to low",
    icon: ArrowDown,
    tone: "text-danger",
  },
  closing: {
    label: "Date",
    detail: "earliest closing first",
    icon: CalendarDays,
    tone: "text-foreground",
  },
  yes: {
    label: "Yes %",
    detail: "highest first",
    icon: CircleCheck,
    tone: "text-success",
  },
  no: {
    label: "No %",
    detail: "highest first",
    icon: CircleX,
    tone: "text-danger",
  },
};

/**
 * The Markets filter icon beside the topic chips. A choice applies as soon as
 * it is pressed and closes the panel; the icon then shows that choice. Clear
 * returns to the listing's own order and leaves the topic alone.
 */
export function MarketSortFilter({
  value,
  onChange,
}: {
  value: MarketSort | null;
  onChange: (sort: MarketSort | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value && OPTIONS[value];
  const Icon = selected ? selected.icon : SlidersHorizontal;
  const name = selected
    ? `Filter markets: ${selected.label}, ${selected.detail}`
    : "Filter markets";

  function choose(sort: MarketSort | null) {
    onChange(sort);
    setOpen(false);
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <IconTooltip label={name} disabled={open}>
        <Popover.Trigger
          aria-label={name}
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full border-2 border-gold transition-[transform,background-color,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            selected
              ? cn("bg-card", selected.tone)
              : "bg-gold text-feature-ink",
          )}
        >
          <Icon
            aria-hidden="true"
            data-sort-icon={value ?? "none"}
            strokeWidth={2.5}
            className="size-4"
          />
        </Popover.Trigger>
      </IconTooltip>
      <Popover.Portal>
        <Popover.Positioner
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="z-50"
        >
          <Popover.Popup className={cn(FILTER_POPUP_CLASS, "w-60 space-y-3")}>
            <Popover.Title className="text-sm font-semibold">
              Filter markets
            </Popover.Title>
            <div className="grid grid-cols-2 gap-2">
              {MARKET_SORTS.map((sort) => {
                const { label, detail, icon: OptionIcon, tone } = OPTIONS[sort];
                return (
                  <button
                    key={sort}
                    type="button"
                    aria-label={`${label}, ${detail}`}
                    aria-pressed={sort === value}
                    onClick={() => choose(sort)}
                    className={cn(
                      "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      tone,
                      sort === "closing" && "col-span-2",
                      sort === value
                        ? "border-current bg-current/10"
                        : "border-border bg-card hover:border-current",
                    )}
                  >
                    {label}
                    <OptionIcon
                      aria-hidden="true"
                      strokeWidth={2.5}
                      className="size-4"
                    />
                  </button>
                );
              })}
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={!value}
              onClick={() => choose(null)}
            >
              Clear
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
