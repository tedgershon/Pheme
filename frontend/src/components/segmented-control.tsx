"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A muted track with one raised pill on the active option. The pill slides to
 * a new option (200ms ease-out); the content it controls swaps instantly.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  renderLabel = (option) => option,
  tone = "muted",
  className,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  renderLabel?: (option: T) => string;
  /** muted: grey track, white pill. brand: white track, brand-tint pill. */
  tone?: "muted" | "brand";
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(
    null,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the selection or options change
  useLayoutEffect(() => {
    const active = trackRef.current?.querySelector<HTMLElement>(
      '[aria-pressed="true"]',
    );
    if (active) setPill({ left: active.offsetLeft, width: active.offsetWidth });
  }, [value, options]);

  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="sr-only">{label}</legend>
      <div
        ref={trackRef}
        className={cn(
          "relative inline-flex gap-0.5 rounded-[10px] p-[3px]",
          tone === "brand" ? "border border-border bg-card" : "bg-muted",
        )}
      >
        {pill && (
          <span
            aria-hidden="true"
            className={cn(
              "absolute top-[3px] bottom-[3px] rounded-[7px] transition-[transform,width] duration-200 ease-out",
              tone === "brand"
                ? "bg-brand-tint"
                : "bg-card shadow-[0_1px_2px_rgba(0,0,0,0.12)]",
            )}
            style={{
              width: pill.width,
              transform: `translateX(${pill.left - 3}px)`,
              left: 3,
            }}
          />
        )}
        {options.map((option) => {
          const active = option === value;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={cn(
                "relative h-7 rounded-[7px] px-3 text-[13px] leading-[18px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                active
                  ? tone === "brand"
                    ? "font-semibold text-brand-tint-foreground"
                    : "font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:text-foreground",
                !pill &&
                  active &&
                  (tone === "brand"
                    ? "bg-brand-tint"
                    : "bg-card shadow-[0_1px_2px_rgba(0,0,0,0.12)]"),
              )}
            >
              {renderLabel(option)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
