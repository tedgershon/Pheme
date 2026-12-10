"use client";

import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, Tag } from "lucide-react";
import { CATEGORIES } from "@/lib/constants";

const ALL = "All topics";

/**
 * Single-topic filter for the rankings. Opens from its trigger
 * (scale 0.97 + fade, 160ms ease-out; exit 120ms).
 */
export function TopicMenu({
  value,
  onChange,
}: {
  /** null = all topics */
  value: string | null;
  onChange: (topic: string | null) => void;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Category: ${value ?? ALL}`}
        className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-border bg-card pr-2.5 pl-3 text-[13px] leading-[18px] font-medium transition-colors hover:border-foreground/25 data-[popup-open]:border-foreground/25"
      >
        <Tag aria-hidden="true" className="size-3.5 text-muted-foreground" />
        {value ?? ALL}
        <ChevronDown
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="start" sideOffset={6} className="z-50">
          <Menu.Popup className="max-h-[var(--available-height)] min-w-44 origin-[var(--transform-origin)] overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg outline-none transition-[opacity,scale] duration-[160ms] ease-out data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[120ms] data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0">
            <Menu.RadioGroup
              value={value ?? ALL}
              onValueChange={(next: string) =>
                onChange(next === ALL ? null : next)
              }
            >
              {[ALL, ...CATEGORIES].map((topic) => (
                <Menu.RadioItem
                  key={topic}
                  value={topic}
                  closeOnClick
                  className="flex cursor-default items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm outline-none select-none data-[highlighted]:bg-muted data-[checked]:font-semibold"
                >
                  {topic}
                  <Menu.RadioItemIndicator>
                    <Check
                      aria-hidden="true"
                      className="size-3.5 text-brand-accent"
                    />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
