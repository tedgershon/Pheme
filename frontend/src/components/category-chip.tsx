"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A category pill. Picker (multi-select) shows a check when on; filter
 * (single-select) does not. Press scales to 0.97; the check enters from
 * scale 0.9 with a fade.
 */
export function CategoryChip({
  label,
  selected,
  onClick,
  showCheck = false,
  disabled,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  showCheck?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm leading-5 transition-[transform,background-color,border-color,color] duration-[120ms] ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected
          ? "border-brand-accent bg-brand-tint font-semibold text-brand-tint-foreground"
          : "border-border bg-card font-medium text-foreground hover:border-foreground/25",
      )}
    >
      {showCheck && selected && (
        <Check
          aria-hidden="true"
          strokeWidth={2.5}
          className="size-3.5 animate-in fade-in-0 zoom-in-90 duration-150 ease-out"
        />
      )}
      {label}
    </button>
  );
}
