"use client";

import { RotateCcw } from "lucide-react";
import { CategoryChip } from "@/components/category-chip";

/** Single-select topic chips for browsing markets, with a reset link. */
export function CategoryFilter({
  categories,
  selected,
  onSelect,
}: {
  categories: string[];
  selected: string | null;
  onSelect: (category: string | null) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
      data-testid="category-filter"
    >
      <fieldset className="min-w-0 flex-1">
        <legend className="sr-only">Category</legend>
        <div className="flex flex-wrap gap-2">
          {["All", ...categories].map((category) => (
            <CategoryChip
              key={category}
              label={category}
              selected={(selected ?? "All") === category}
              onClick={() => onSelect(category === "All" ? null : category)}
            />
          ))}
        </div>
      </fieldset>
      {selected !== null && (
        <button
          type="button"
          onClick={() => onSelect(null)}
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <RotateCcw aria-hidden="true" className="size-3.5" />
          Reset filters
        </button>
      )}
    </div>
  );
}
