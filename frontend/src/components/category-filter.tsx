"use client";

import { FilterButtons } from "@/components/filter-buttons";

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
    <div className="border-b border-border" data-testid="category-filter">
      <div className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 py-2.5">
        <FilterButtons
          label="Category"
          options={["All", ...categories]}
          selected={selected ?? "All"}
          onSelect={(value) => onSelect(value === "All" ? null : value)}
        />
      </div>
    </div>
  );
}
