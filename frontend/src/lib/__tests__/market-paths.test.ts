import { describe, expect, it } from "vitest";
import { CATEGORIES } from "@/features/market-topics/taxonomy";
import { marketsTopic, topicSlug } from "@/lib/filter-paths";
import { isMarketId, marketPath } from "@/lib/market-paths";

// Readable market paths.

describe("isMarketId", () => {
  it.each([
    ["3f2504e0-4f89-11d3-9a0c-0305e82c3301", true],
    ["3F2504E0-4F89-11D3-9A0C-0305E82C3301", true],
    ["3f2504e04f8911d39a0c0305e82c3301", false],
    ["3f2504e0-4f89-11d3-9a0c-0305e82c3301-2", false],
    ["will-cmu-win-homecoming", false],
    ["market", false],
    ["create", false],
    ["all", false],
  ])("%s -> %s", (segment, expected) => {
    expect(isMarketId(segment)).toBe(expected);
  });
});

describe("marketPath", () => {
  const id = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

  it("links to the slug", () => {
    expect(marketPath({ id, slug: "will-cmu-win-homecoming" })).toBe(
      "/markets/will-cmu-win-homecoming",
    );
  });

  it.each([undefined, null, ""])(
    "falls back to the redirecting UUID path when the slug is %s",
    (slug) => {
      expect(marketPath({ id, slug })).toBe(`/markets/${id}`);
    },
  );

  it.each(CATEGORIES)(
    "a market titled %s keeps a path apart from the topic filter",
    (topic) => {
      // The database numbers slugs that would take a topic's segment.
      const path = marketPath({ id, slug: `${topicSlug(topic)}-2` });
      expect(path).not.toBe(`/markets/${topicSlug(topic)}`);
      expect(marketsTopic(path)).toBeNull();
    },
  );
});
