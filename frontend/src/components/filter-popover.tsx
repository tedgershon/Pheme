"use client";

import { Popover } from "@base-ui/react/popover";
import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { CategoryChip } from "@/components/category-chip";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { CATEGORIES } from "@/lib/constants";
import {
  MARKET_SORT_LABELS,
  MARKET_SORTS,
  type MarketSort,
  marketSortFromParam,
} from "@/lib/market-sort";
import { cn } from "@/lib/utils";

/** The panel itself, without its width; shared with the Markets filter. */
export const FILTER_POPUP_CLASS =
  "max-h-[var(--available-height)] origin-[var(--transform-origin)] overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg outline-none transition-[opacity,scale] duration-[160ms] ease-out data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[120ms] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0";

interface FilterFormProps<T> {
  label: string;
  /** The filters in effect. */
  value: T;
  defaults: T;
  onApply: (next: T) => void;
  /** Why the choices cannot be applied, or null when they can. */
  validate?: (draft: T) => string | null;
  children: (draft: T, update: (changes: Partial<T>) => void) => ReactNode;
}

/**
 * A filter icon that opens a pop-up of choices for one section (#169). Edits
 * stay in the pop-up until Apply; Clear restores the defaults at once; Cancel,
 * Escape and a press outside discard them. Focus returns to the icon.
 */
export function FilterPopover<T extends object>({
  activeCount,
  ...form
}: FilterFormProps<T> & {
  /** How many filters differ from the defaults, shown on the icon. */
  activeCount: number;
}) {
  const [open, setOpen] = useState(false);
  const { label } = form;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <IconTooltip label={label} disabled={open}>
        <Popover.Trigger
          aria-label={activeCount ? `${label}, ${activeCount} active` : label}
          className={cn(
            buttonVariants({ variant: "outline", size: "icon" }),
            "relative",
          )}
        >
          <SlidersHorizontal aria-hidden="true" />
          {activeCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-full bg-primary text-[10px] leading-none font-bold text-primary-foreground tabular-nums"
            >
              {activeCount}
            </span>
          )}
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
            className={cn(
              FILTER_POPUP_CLASS,
              "w-[min(20rem,calc(100vw-2rem))]",
            )}
          >
            {/* Mounted on open, so each opening starts from the filters in effect. */}
            <FilterForm {...form} close={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FilterForm<T extends object>({
  label,
  value,
  defaults,
  onApply,
  validate,
  children,
  close,
}: FilterFormProps<T> & { close: () => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  function commit(next: T) {
    const problem = validate?.(next) ?? null;
    setError(problem);
    if (problem) return;
    onApply(next);
    close();
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        commit(draft);
      }}
    >
      <Popover.Title className="text-sm font-semibold">{label}</Popover.Title>
      {children(draft, (changes) => {
        setError(null);
        setDraft((current) => ({ ...current, ...changes }));
      })}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2 pb-1">
        <Button
          variant="ghost"
          size="sm"
          className="mr-auto"
          onClick={() => commit(defaults)}
        >
          Clear
        </Button>
        <Popover.Close
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Cancel
        </Popover.Close>
        <Button type="submit" size="sm">
          Apply
        </Button>
      </div>
    </form>
  );
}

/** Names the filters in effect under a section heading, with a way to clear them. */
export function ActiveFilters({
  labels,
  section,
  onClear,
}: {
  labels: string[];
  /** What the filters apply to, to tell one Clear button from another. */
  section: string;
  onClear: () => void;
}) {
  if (!labels.length) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Showing: {labels.join(", ")}.{" "}
      <button
        type="button"
        onClick={onClear}
        className="font-semibold text-brand-accent hover:underline"
      >
        Clear filters<span className="sr-only"> for {section}</span>
      </button>
    </p>
  );
}

/** One choice from a few, as chips under a visible label. */
export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <CategoryChip
            key={option.value}
            label={option.label}
            selected={option.value === value}
            onClick={() => onChange(option.value)}
          />
        ))}
      </div>
    </fieldset>
  );
}

const TOPIC_OPTIONS = ["All", ...CATEGORIES].map((topic) => ({
  value: topic,
  label: topic,
}));

/** Market topic, where null is All. */
export function TopicChips({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (topic: string | null) => void;
}) {
  return (
    <FilterChips
      label="Topic"
      options={TOPIC_OPTIONS}
      value={value ?? "All"}
      onChange={(topic) => onChange(topic === "All" ? null : topic)}
    />
  );
}

export const FILTER_INPUT_CLASS =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function SortSelect({
  value,
  onChange,
  defaultLabel,
}: {
  value: MarketSort | null;
  onChange: (sort: MarketSort | null) => void;
  /** Describes the order without a chosen sort. */
  defaultLabel: string;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        Sort by
      </label>
      <select
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(marketSortFromParam(e.target.value))}
        className={FILTER_INPUT_CLASS}
      >
        <option value="">{defaultLabel}</option>
        {MARKET_SORTS.map((sort) => (
          <option key={sort} value={sort}>
            {MARKET_SORT_LABELS[sort]}
          </option>
        ))}
      </select>
    </div>
  );
}
