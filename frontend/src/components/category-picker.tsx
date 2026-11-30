"use client";

import { CategoryChip } from "@/components/category-chip";
import { CATEGORIES } from "@/lib/constants";

/**
 * Multi-select topic chips for Create Market and admin review. "All" is on
 * until a topic is picked and never sits beside one; clearing every topic
 * turns it back on. `selected` holds topics only (never "All").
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
      aria-describedby={invalid ? `${id}-error` : undefined}
      className="space-y-2"
    >
      <legend className="mb-2 text-sm font-medium">Categories</legend>
      <div className="flex flex-wrap gap-2">
        <CategoryChip
          label="All"
          selected={selected.length === 0}
          onClick={() => onChange([])}
          showCheck
          disabled={disabled}
        />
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
