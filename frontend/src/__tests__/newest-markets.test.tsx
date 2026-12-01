import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NewestMarkets } from "@/app/markets/markets-client";
import type { Market } from "@/lib/types";

const market: Market = {
  id: "game",
  slug: "will-cmu-win",
  title: "Will CMU win?",
  description: "",
  creator_id: "creator",
  created_at: "2026-01-01",
  close_at: "2099-01-01",
  status: "open",
  resolution_criteria: "",
  yes_pool_total: 45,
  no_pool_total: 110,
  resolved_outcome: null,
  resolved_at: null,
  categories: ["Sports"],
  market_type: "binary",
  multichoice_type: null,
};

describe("Newest Markets rows", () => {
  it.each([
    [45, 110, "No 71%", "text-danger"],
    [110, 45, "Yes 71%", "text-success"],
    [10, 10, "Yes 50%", "text-success"],
    [499, 501, "Yes 50%", "text-success"],
    [0, 0, "Yes 50%", "text-success"],
  ] as const)(
    "labels the leading share for pools of %i and %i",
    (yes, no, label, color) => {
      const row = renderToStaticMarkup(
        <NewestMarkets
          markets={[{ ...market, yes_pool_total: yes, no_pool_total: no }]}
        />,
      );
      expect(row).toContain(`class="${color}">${label}</span>`);
      expect(row).toContain("Sports");
      expect(row).toContain('href="/markets/will-cmu-win"');
      expect(row).toMatch(
        /<a\b(?=[^>]*href="\/markets\/will-cmu-win")(?=[^>]*aria-label="Predict on Will CMU win\?")[^>]*>Predict<\/a>/,
      );
    },
  );

  it("names the leading multichoice option and omits the stored All category", () => {
    const option = {
      market_id: market.id,
      created_at: market.created_at,
      is_winner: null,
    };
    const row = renderToStaticMarkup(
      <NewestMarkets
        markets={[
          {
            ...market,
            market_type: "multichoice",
            multichoice_type: "exclusive",
            categories: ["All"],
            options: [
              {
                ...option,
                id: "a",
                label: "Alpha",
                pool_total: 1,
                sort_order: 0,
              },
              {
                ...option,
                id: "b",
                label: "Beta",
                pool_total: 3,
                sort_order: 1,
              },
            ],
          },
        ]}
      />,
    );
    expect(row).toContain("Beta 75%");
    expect(row).not.toContain(">All<");
  });
});
