"use client";

import { CategoryChip } from "@/components/category-chip";
import { CATEGORIES } from "@/lib/constants";

/**
 * Multi-select topic chips for Create Market and admin review. Topics are
 * optional, so the picker offers only named topics; "All" is a browse filter,
 * not a choice here. An empty selection leaves the market uncategorized.
 */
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
  function toggle(topic: string) {
    onChange(
      selected.includes(topic)
        ? selected.filter((value) => value !== topic)
        : [...selected, topic],
    );
  }

  return (
    <fieldset
      id={id}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? `${id}-hint ${id}-error` : `${id}-hint`}
      className="space-y-2"
    >
      <legend className="mb-2 text-sm font-medium">
        Categories (optional)
      </legend>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        Markets without a category appear only under All.
      </p>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((topic) => (
          <CategoryChip
            key={topic}
            label={topic}
            selected={selected.includes(topic)}
            onClick={() => toggle(topic)}
            showCheck
            disabled={disabled}
          />
        ))}
      </div>
    </fieldset>
  );
}
