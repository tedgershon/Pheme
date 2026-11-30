import { describe, expect, it } from "vitest";
import { MAX_MARKET_TITLE_LENGTH } from "../constants";
import { formatInstantInZone, zonedLocalDateTimeToUtcDate } from "../datetime";
import {
  addCalendarYears,
  closeAtPickerBounds,
  type MarketFormValues,
  mapFieldErrors,
  normalizeMarketLink,
  validateMarketForm,
} from "../market-form";

const NOW = new Date("2026-06-01T12:00:00Z");

function values(overrides: Partial<MarketFormValues> = {}): MarketFormValues {
  return {
    title: "Will CMU win?",
    description: "A description",
    closeAt: "2026-07-01T12:00",
    closeTimezone: "UTC",
    resolutionCriteria: "Official result",
    officialSource: "cmu.edu",
    yesCriteria: "Yes",
    noCriteria: "No",
    ambiguityCriteria: "Unclear",
    link: "",
    ...overrides,
  };
}

describe("mapFieldErrors", () => {
  it("maps backend errors to inputs and strips the Pydantic prefix", () => {
    const { byField, unmapped } = mapFieldErrors([
      {
        field: "body.title",
        message: "Value error, Title must be 120 characters or fewer",
      },
      { field: "body.options.1.label", message: "Bad option" },
      { field: "body.close_at", message: "close_at must be soon" },
    ]);
    expect(byField).toEqual({
      title: "Title must be 120 characters or fewer",
      close_at: "close_at must be soon",
    });
    expect(unmapped).toEqual(["Bad option"]);
  });

  it("keeps the first message per field and surfaces unknown fields", () => {
    const { byField, unmapped } = mapFieldErrors([
      { field: "body.title", message: "first" },
      { field: "body.title", message: "second" },
      { field: "body.market_type", message: "Input should be binary" },
    ]);
    expect(byField).toEqual({ title: "first" });
    expect(unmapped).toEqual(["Input should be binary"]);
  });
});

describe("closeAtPickerBounds", () => {
  it("is now + 1h and two calendar years out in the selected zone", () => {
    expect(closeAtPickerBounds(NOW, "UTC")).toEqual({
      min: "2026-06-01T13:00",
      max: "2028-06-01T12:00",
    });
    // The limit is the same instant; June is EDT (UTC-4) in both years.
    expect(closeAtPickerBounds(NOW, "America/New_York")).toEqual({
      min: "2026-06-01T09:00",
      max: "2028-06-01T08:00",
    });
    // A November request ends in November, but the zone offset is still EST.
    expect(
      closeAtPickerBounds(new Date("2026-11-01T12:00:00Z"), "America/New_York"),
    ).toEqual({ min: "2026-11-01T08:00", max: "2028-11-01T08:00" });
  });

  it("uses the February 28 fallback when the request is on February 29", () => {
    expect(
      closeAtPickerBounds(new Date("2028-02-29T12:00:00Z"), "UTC").max,
    ).toBe("2030-02-28T12:00");
  });

  it("round-trips through the zoned conversion across a DST change", () => {
    const now = new Date("2026-03-07T12:00:00Z");
    const { min, max } = closeAtPickerBounds(now, "America/New_York");
    expect(zonedLocalDateTimeToUtcDate(min, "America/New_York")).toEqual(
      new Date(now.getTime() + 3_600_000),
    );
    expect(zonedLocalDateTimeToUtcDate(max, "America/New_York")).toEqual(
      addCalendarYears(now, 2),
    );
  });
});

describe("addCalendarYears", () => {
  it.each([
    ["2026-01-01T00:00:00Z", "2028-01-01T00:00:00Z"],
    ["2026-12-31T23:59:59Z", "2028-12-31T23:59:59Z"],
    // The interval spans Feb 29, 2028 but the anniversary is unchanged.
    ["2027-03-01T09:30:00Z", "2029-03-01T09:30:00Z"],
    // Leap day to leap day.
    ["2026-02-28T12:00:00Z", "2028-02-28T12:00:00Z"],
    // Feb 29 has no anniversary in 2030, so Feb 28.
    ["2028-02-29T12:00:00Z", "2030-02-28T12:00:00Z"],
  ])("moves %s to %s", (from, to) => {
    expect(addCalendarYears(new Date(from), 2)).toEqual(new Date(to));
  });
});

describe("formatInstantInZone", () => {
  it("renders midnight as 00 rather than 24", () => {
    expect(formatInstantInZone(new Date("2026-06-01T00:00:00Z"), "UTC")).toBe(
      "2026-06-01T00:00",
    );
  });
});

describe("normalizeMarketLink", () => {
  it.each([
    ["cmu.edu/news", "https://cmu.edu/news"],
    ["  www.cmu.edu/news?a=b:c  ", "https://www.cmu.edu/news?a=b:c"],
    ["localhost:3000/markets", "https://localhost:3000/markets"],
    ["http://cmu.edu", "http://cmu.edu"],
    ["https://cmu.edu", "https://cmu.edu"],
    ["ftp://cmu.edu", "ftp://cmu.edu"],
    ["javascript:alert(1)", "javascript:alert(1)"],
    ["   ", ""],
  ])("normalizes %j to %j", (raw, expected) => {
    expect(normalizeMarketLink(raw)).toBe(expected);
  });
});

describe("validateMarketForm", () => {
  it("accepts a valid binary market", () => {
    expect(validateMarketForm(values(), NOW)).toEqual({});
  });

  it("reports every invalid field at once", () => {
    const errors = validateMarketForm(
      values({
        title: "T".repeat(MAX_MARKET_TITLE_LENGTH + 1),
        description: " ",
        link: "ftp://nope",
      }),
      NOW,
    );
    expect(Object.keys(errors).sort()).toEqual([
      "description",
      "link",
      "title",
    ]);
    expect(errors.title).toBe("Title must be 120 characters or fewer.");
  });

  it("accepts a link without a scheme and rejects other schemes", () => {
    expect(validateMarketForm(values({ link: "cmu.edu" }), NOW).link).toBe(
      undefined,
    );
    expect(
      validateMarketForm(values({ link: "javascript:alert(1)" }), NOW).link,
    ).toMatch(/Must start with http/);
    // The limit counts the added https:// (8 characters).
    expect(
      validateMarketForm(values({ link: `a.co/${"a".repeat(487)}` }), NOW).link,
    ).toBeUndefined();
    expect(
      validateMarketForm(values({ link: `a.co/${"a".repeat(488)}` }), NOW).link,
    ).toMatch(/500 characters/);
  });

  it("enforces the close date window", () => {
    expect(
      validateMarketForm(values({ closeAt: "2026-06-01T12:30" }), NOW).close_at,
    ).toMatch(/at least 1 hour/);
    expect(
      validateMarketForm(values({ closeAt: "2028-06-01T12:01" }), NOW).close_at,
    ).toBe("Close date must be no more than 2 years from now.");
    expect(
      validateMarketForm(values({ closeAt: "2026-06-01T14:00" }), NOW).close_at,
    ).toBeUndefined();
    expect(validateMarketForm(values({ closeAt: "" }), NOW).close_at).toBe(
      "Close date is required.",
    );
  });

  it("accepts dates beyond 180 days up to and including two years", () => {
    for (const closeAt of ["2027-01-01T12:00", "2028-06-01T12:00"]) {
      expect(
        validateMarketForm(values({ closeAt }), NOW).close_at,
      ).toBeUndefined();
    }
  });

  it("applies the leap-day rule at the two-year limit", () => {
    const feb29 = new Date("2028-02-29T12:00:00Z");
    expect(
      validateMarketForm(values({ closeAt: "2030-02-28T12:00" }), feb29)
        .close_at,
    ).toBeUndefined();
    expect(
      validateMarketForm(values({ closeAt: "2030-02-28T12:01" }), feb29)
        .close_at,
    ).toMatch(/no more than 2 years/);
    // Spanning Feb 29, 2028 does not shorten or extend the window.
    const mar1 = new Date("2027-03-01T09:30:00Z");
    expect(
      validateMarketForm(values({ closeAt: "2029-03-01T09:30" }), mar1)
        .close_at,
    ).toBeUndefined();
    expect(
      validateMarketForm(values({ closeAt: "2029-03-01T09:31" }), mar1)
        .close_at,
    ).toMatch(/no more than 2 years/);
  });

  it("applies the window in the selected timezone", () => {
    // 09:30 New York (EDT) is 13:30 UTC, 1.5h after NOW: valid.
    const ok = values({
      closeAt: "2026-06-01T09:30",
      closeTimezone: "America/New_York",
    });
    expect(validateMarketForm(ok, NOW).close_at).toBeUndefined();
    // The same wall clock in UTC is already in the past.
    expect(
      validateMarketForm({ ...ok, closeTimezone: "UTC" }, NOW).close_at,
    ).toBeDefined();
  });
});
