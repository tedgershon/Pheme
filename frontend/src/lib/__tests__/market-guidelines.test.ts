import { describe, expect, it } from "vitest";
import { MAX_MARKET_REVIEW_NOTES_LENGTH } from "@/lib/constants";
import {
  guidelineNoteLine,
  MARKET_GUIDELINE_CATEGORIES,
  PROFANITY_RULE,
} from "@/lib/market-guidelines";

describe("market approval guidelines", () => {
  it("publishes the ten stable report keys in order", () => {
    expect(MARKET_GUIDELINE_CATEGORIES.map((c) => c.key)).toEqual([
      "student_privacy",
      "minor_subject",
      "self_harm",
      "violence",
      "illegal_activity",
      "substance_use",
      "discrimination",
      "sexual_content",
      "harassment",
      "misleading_information",
    ]);
  });

  it("gives every category a distinct label and a description", () => {
    const labels = MARKET_GUIDELINE_CATEGORIES.map((c) => c.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const category of MARKET_GUIDELINE_CATEGORIES) {
      expect(category.description.length).toBeGreaterThan(0);
    }
  });

  it("covers profanity, which the create form's note names", () => {
    expect(PROFANITY_RULE.description).toMatch(/profanity/);
  });

  it("quotes a rule as one note line that fits a denial note", () => {
    const violence = MARKET_GUIDELINE_CATEGORIES[3];
    expect(guidelineNoteLine(violence)).toBe(
      `Violence or threats: ${violence.description}`,
    );
    for (const rule of [PROFANITY_RULE, ...MARKET_GUIDELINE_CATEGORIES]) {
      expect(guidelineNoteLine(rule).length).toBeLessThan(
        MAX_MARKET_REVIEW_NOTES_LENGTH,
      );
    }
  });
});
