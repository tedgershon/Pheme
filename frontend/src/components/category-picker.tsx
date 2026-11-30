"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDown } from "lucide-react";
import { CATEGORIES } from "@/lib/constants";

export function CategoryPicker({
  id,
  selected,
  onChange,
  invalid,
  disabled,
}: {
  id: string;
  selected: string[];
  onChange: (topics: string[]) => void;
  invalid?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Categories (optional)
      </label>
      <Popover.Root>
        <Popover.Trigger
          id={id}
          type="button"
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-primary/30 aria-invalid:border-danger"
        >
          {selected.length ? selected.join(", ") : "Select categories"}
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner align="start" sideOffset={4} className="z-50">
            <Popover.Popup
              aria-label="Market categories"
              className="max-h-[var(--available-height)] w-[var(--anchor-width)] overflow-auto rounded-lg border border-border bg-background p-1 shadow-lg"
            >
              {CATEGORIES.map((topic) => (
                <label
                  key={topic}
                  className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus-within:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(topic)}
                    className="size-4 accent-primary"
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? [...selected, topic]
                          : selected.filter((value) => value !== topic),
                      )
                    }
                  />
                  {topic}
                </label>
              ))}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
