"use client";

import { Popover } from "@base-ui/react/popover";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, ListFilter } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { CategoryChip } from "@/components/category-chip";
import { SortIcon, type SortIconSource } from "@/components/sort-icon";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";

/**
 * An icon that opens a panel of choices for one section (#169). Each choice
 * applies as it is made, so the panel stays open until Escape or a press
 * outside. Clear restores the defaults.
 */
export function FilterPopover({
  title,
  name = title,
  icon = ListFilter,
  activeCount = 0,
  canClear = activeCount > 0,
  onClear,
  align = "start",
  children,
}: {
  title: string;
  /** Names the icon when it says more than the title. */
  name?: string;
  icon?: SortIconSource;
  /** How many filters differ from the defaults, shown on the icon. */
  activeCount?: number;
  canClear?: boolean;
  onClear: () => void;
  align?: "start" | "end";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [clears, setClears] = useState(0);
  const choices = useRef<HTMLDivElement>(null);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <IconTooltip label={name} disabled={open}>
        <Popover.Trigger
          aria-label={activeCount ? `${name}, ${activeCount} active` : name}
          className="relative grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground transition-[transform,border-color] duration-[120ms] ease-out hover:border-foreground/25 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[popup-open]:border-foreground/25"
        >
          <SortIcon icon={icon} />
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
          align={align}
          sideOffset={8}
          collisionPadding={16}
          className="z-50"
        >
          <Popover.Popup
            initialFocus={() => choices.current?.querySelector("button")}
            className="max-h-[var(--available-height)] w-[min(18rem,calc(100vw-2rem))] origin-[var(--transform-origin)] space-y-2 overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg outline-none transition-[opacity,scale] duration-[160ms] ease-out data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[120ms] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0"
          >
            <div className="-mt-1.5 flex items-center justify-between gap-2">
              <Popover.Title className="text-sm font-semibold">
                {title}
              </Popover.Title>
              {/* Stays focusable, so pressing it does not drop the focus. */}
              <Button
                variant="ghost"
                size="sm"
                disabled={!canClear}
                focusableWhenDisabled
                className="-mr-2.5 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                onClick={() => {
                  onClear();
                  setClears(clears + 1);
                }}
              >
                Clear
              </Button>
            </div>
            {/* Remounted by Clear, which also empties a half-typed date. */}
            <div key={clears} ref={choices} className="space-y-4">
              {children}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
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

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  icon?: SortIconSource;
  /** Text color for the icon. */
  tone?: string;
}

function OptionContent({ label, icon, tone }: FilterOption<string>) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {icon && <SortIcon icon={icon} className={tone} />}
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

/** One choice from a list, as a drop-down whose options can carry icons. */
export function FilterSelect<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    // The wrapper also holds the hidden input that Select adds for forms.
    <div>
      <Select.Root
        modal={false}
        items={options}
        value={value}
        onValueChange={(next) => next !== null && onChange(next)}
      >
        <Select.Label className="mb-2 text-sm font-medium">
          {label}
        </Select.Label>
        <Select.Trigger className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-2.5 text-left text-sm transition-colors outline-none hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:border-foreground/25">
          {selected && <OptionContent {...selected} />}
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            alignItemWithTrigger={false}
            sideOffset={6}
            collisionPadding={16}
            className="z-[60]"
          >
            <Select.Popup className="max-h-[var(--available-height)] w-[var(--anchor-width)] origin-[var(--transform-origin)] overflow-y-auto rounded-xl border border-border bg-card p-1 text-card-foreground shadow-lg outline-none transition-[opacity,scale] duration-[160ms] ease-out data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[120ms] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0">
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  className="flex cursor-default items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-muted data-[selected]:font-semibold"
                >
                  <Select.ItemText className="min-w-0">
                    <OptionContent {...option} />
                  </Select.ItemText>
                  <Select.ItemIndicator className="shrink-0">
                    <Check
                      aria-hidden="true"
                      className="size-3.5 text-brand-accent"
                    />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
