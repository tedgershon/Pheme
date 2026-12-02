"use client";

import { CategoryChip } from "@/components/category-chip";

/** Single-select topic chips for browsing markets. "All" clears the filter. */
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
    <fieldset className="min-w-0" data-testid="category-filter">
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
  );
}
