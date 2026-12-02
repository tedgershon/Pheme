import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignInFeatures } from "@/app/sign-in/sign-in-features";

describe("sign-in features", () => {
  const html = renderToStaticMarkup(<SignInFeatures />);

  it("lays the three features out as equal columns", () => {
    expect(html).toMatch(/^<ul class="[^"]*\bgrid-cols-3\b/);
    expect(html.match(/<li\b/g)).toHaveLength(3);
  });

  it("reads each heading then its caption, in order", () => {
    // A forced line break reads as a space.
    const text = [...html.matchAll(/<p\b[^>]*>(.*?)<\/p>/g)].map((m) =>
      m[1].replace(/<br\/>/g, " "),
    );
    expect(text).toEqual([
      "Predict",
      "with virtual Tartan Coins",
      "Resolve",
      "to earn a coin reward",
      "Climb",
      "the campus leaderboard",
    ]);
  });

  it("hides every icon from screen readers", () => {
    const items = html.split("<li").slice(1);
    for (const item of items) {
      expect(item).toMatch(
        /^[^>]*>\s*<span aria-hidden="true"[^>]*>.*?<\/span><p/,
      );
    }
  });
});
