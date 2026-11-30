"use client";

import { Button } from "@/components/ui/button";

export function FilterButtons<T extends string>({
  label,
  options,
  selected,
  onSelect,
  labels,
}: {
  label: string;
  options: readonly T[];
  selected: T;
  onSelect: (value: T) => void;
  labels?: Record<T, string>;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            aria-pressed={selected === option}
            variant={selected === option ? "default" : "outline"}
            onClick={() => onSelect(option)}
          >
            {labels?.[option] ?? option}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
