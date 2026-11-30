import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CategoryPicker } from "@/components/category-picker";
import { CATEGORIES, storedCategories } from "@/lib/constants";

function chips(selected: string[]) {
  const html = renderToStaticMarkup(
    <CategoryPicker id="categories" selected={selected} onChange={() => {}} />,
  );
  return [
    ...html.matchAll(/aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g),
  ].map(([, pressed, inner]) => ({
    label: inner.replace(/<[^>]+>/g, ""),
    pressed: pressed === "true",
  }));
}

describe("CategoryPicker", () => {
  it("offers only named topics and marks the section optional", () => {
    const html = renderToStaticMarkup(
      <CategoryPicker id="categories" selected={[]} onChange={() => {}} />,
    );
    expect(html).toContain("Categories (optional)");
    expect(chips([]).map((c) => c.label)).toEqual(CATEGORIES);
  });

  it("starts with nothing selected and presses only the chosen topics", () => {
    expect(chips([]).some((c) => c.pressed)).toBe(false);
    expect(
      chips(["Buggy", "Dining"])
        .filter((c) => c.pressed)
        .map((c) => c.label),
    ).toEqual(["Buggy", "Dining"]);
  });

  it("stores an empty selection as uncategorized", () => {
    expect(storedCategories([])).toEqual(["All"]);
    expect(storedCategories(["Clubs"])).toEqual(["Clubs"]);
  });
});
