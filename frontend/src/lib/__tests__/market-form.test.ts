import { describe, expect, it } from "vitest";
import { MAX_MARKET_TITLE_LENGTH } from "../constants";
import {
  formatInstantInZone,
  resolveZonedLocalDateTime,
  zonedLocalDateTimeToUtcDate,
} from "../datetime";
import {
  addCalendarYears,
  closeAtPickerBounds,
  describeCloseAt,
  type MarketFormValues,
  mapFieldErrors,
  normalizeMarketLink,
  resolveCloseAt,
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

describe("close time at the minute boundary", () => {
  const NY = "America/New_York";

  it("rounds the first enabled minute up when now has seconds", () => {
    const now = new Date("2026-06-01T12:00:30.250Z");
    // now + 1h is 13:00:30.250, so 13:00 would be earlier than the minimum.
    expect(closeAtPickerBounds(now, "UTC").min).toBe("2026-06-01T13:01");
    expect(
      validateMarketForm(values({ closeAt: "2026-06-01T13:00" }), now).close_at,
    ).toMatch(/at least 1 hour/);
    expect(
      validateMarketForm(values({ closeAt: "2026-06-01T13:01" }), now).close_at,
    ).toBeUndefined();
  });

  it("keeps a minute that is already whole, and rounds up one millisecond past it", () => {
    expect(closeAtPickerBounds(NOW, "UTC").min).toBe("2026-06-01T13:00");
    const justPast = new Date(NOW.getTime() + 1);
    expect(closeAtPickerBounds(justPast, "UTC").min).toBe("2026-06-01T13:01");
  });

  it("accepts the first enabled minute at every second of a minute", () => {
    for (const seconds of [0, 1, 29, 30, 59]) {
      const now = new Date(NOW.getTime() + seconds * 1000 + 999);
      const { min } = closeAtPickerBounds(now, NY);
      expect(
        validateMarketForm(values({ closeAt: min, closeTimezone: NY }), now)
          .close_at,
      ).toBeUndefined();
    }
  });

  it("never enables a minute that fails validation, across clock changes", () => {
    const zones = [
      NY,
      "America/Los_Angeles",
      "America/Phoenix",
      "Pacific/Honolulu",
      "Australia/Lord_Howe",
      "UTC",
    ];
    // Every 7 minutes and 13 seconds over the days around each change.
    const starts = ["2027-03-13T00:00:00Z", "2027-11-06T00:00:00Z"];
    for (const start of starts) {
      for (
        let t = Date.parse(start);
        t < Date.parse(start) + 3 * 86_400_000;
        t += 433_000
      ) {
        const now = new Date(t);
        for (const timeZone of zones) {
          const { min, max } = closeAtPickerBounds(now, timeZone);
          const errors = validateMarketForm(
            values({ closeAt: min, closeTimezone: timeZone }),
            now,
          );
          expect(
            errors.close_at,
            `${timeZone} min at ${now.toISOString()}`,
          ).toBe(undefined);
          const last = validateMarketForm(
            values({ closeAt: max, closeTimezone: timeZone }),
            now,
          );
          expect(last.close_at, `${timeZone} max at ${now.toISOString()}`).toBe(
            undefined,
          );
        }
      }
    }
  });
});

describe("wall times across a clock change", () => {
  const NY = "America/New_York";
  // The US spring change is Sunday 2027-03-14 (02:00 EST becomes 03:00 EDT)
  // and the fall change is Sunday 2027-11-07 (02:00 EDT becomes 01:00 EST).
  const BEFORE_SPRING = new Date("2027-03-01T12:00:00Z");
  const BEFORE_FALL = new Date("2027-10-01T12:00:00Z");

  it("rejects a time the clock skips instead of moving it to another hour", () => {
    // The shipped helper used to return 07:30Z here, which displays as 03:30.
    expect(resolveZonedLocalDateTime("2027-03-14T02:30", NY)).toEqual({
      kind: "gap",
    });
    expect(zonedLocalDateTimeToUtcDate("2027-03-14T02:30", NY)).toBeNull();
    const errors = validateMarketForm(
      values({ closeAt: "2027-03-14T02:30", closeTimezone: NY }),
      BEFORE_SPRING,
    );
    expect(errors.close_at).toBe(
      "Mar 14, 2027, 2:30 AM does not exist in America/New_York: clocks skip forward then. Choose a different time.",
    );
    // Both edges of the skipped hour: 02:00 is skipped, 01:59 and 03:00 are not.
    expect(resolveZonedLocalDateTime("2027-03-14T02:00", NY).kind).toBe("gap");
    expect(resolveZonedLocalDateTime("2027-03-14T02:59", NY).kind).toBe("gap");
    expect(resolveZonedLocalDateTime("2027-03-14T01:59", NY)).toEqual({
      kind: "unique",
      instant: new Date("2027-03-14T06:59:00Z"),
    });
    expect(resolveZonedLocalDateTime("2027-03-14T03:00", NY)).toEqual({
      kind: "unique",
      instant: new Date("2027-03-14T07:00:00Z"),
    });
  });

  it("treats the same wall time as valid in a zone that does not skip it", () => {
    expect(
      validateMarketForm(
        values({
          closeAt: "2027-03-14T02:30",
          closeTimezone: "America/Phoenix",
        }),
        BEFORE_SPRING,
      ).close_at,
    ).toBeUndefined();
    expect(zonedLocalDateTimeToUtcDate("2027-03-14T02:30", "UTC")).toEqual(
      new Date("2027-03-14T02:30:00Z"),
    );
  });

  it("finds both instants of a repeated time and states which one is used", () => {
    expect(resolveZonedLocalDateTime("2027-11-07T01:30", NY)).toEqual({
      kind: "repeated",
      earlier: new Date("2027-11-07T05:30:00Z"),
      later: new Date("2027-11-07T06:30:00Z"),
    });
    const resolved = resolveCloseAt("2027-11-07T01:30", NY, BEFORE_FALL);
    expect(resolved).toMatchObject({
      ok: true,
      instant: new Date("2027-11-07T05:30:00Z"),
    });
    if (!resolved.ok) throw new Error("expected an instant");
    const { summary, note } = describeCloseAt(resolved, "2027-11-07T01:30", NY);
    expect(summary).toBe(
      "Closes Sun, Nov 7, 2027, 1:30 AM EDT (UTC-04:00), which is 2027-11-07 05:30 UTC.",
    );
    expect(note).toBe(
      "Nov 7, 2027, 1:30 AM happens twice in America/New_York (UTC-04:00, then UTC-05:00). Using the first.",
    );
    expect(
      validateMarketForm(
        values({ closeAt: "2027-11-07T01:30", closeTimezone: NY }),
        BEFORE_FALL,
      ).close_at,
    ).toBeUndefined();
  });

  it("uses the second occurrence when the first is inside the one-hour minimum", () => {
    // now + 1h is 06:30Z, the second 01:30. The first 01:30 (05:30Z) is too soon.
    const now = new Date("2027-11-07T05:30:00Z");
    expect(closeAtPickerBounds(now, NY).min).toBe("2027-11-07T01:30");
    const resolved = resolveCloseAt("2027-11-07T01:30", NY, now);
    expect(resolved).toMatchObject({
      ok: true,
      instant: new Date("2027-11-07T06:30:00Z"),
    });
    if (!resolved.ok) throw new Error("expected an instant");
    expect(describeCloseAt(resolved, "2027-11-07T01:30", NY).note).toBe(
      "Nov 7, 2027, 1:30 AM happens twice in America/New_York (UTC-04:00, then UTC-05:00). Using the second, because the first is less than 1 hour from now.",
    );
    expect(
      validateMarketForm(
        values({ closeAt: "2027-11-07T01:30", closeTimezone: NY }),
        now,
      ).close_at,
    ).toBeUndefined();
    // One minute earlier is too soon in both occurrences.
    expect(
      validateMarketForm(
        values({ closeAt: "2027-11-07T01:29", closeTimezone: NY }),
        now,
      ).close_at,
    ).toMatch(/at least 1 hour/);
  });

  it("converts an ordinary day exactly and switches zones", () => {
    // 2026-06-01 and 2027-01-15 have no change within a day.
    expect(zonedLocalDateTimeToUtcDate("2026-06-01T09:30", NY)).toEqual(
      new Date("2026-06-01T13:30:00Z"),
    );
    expect(zonedLocalDateTimeToUtcDate("2027-01-15T09:30", NY)).toEqual(
      new Date("2027-01-15T14:30:00Z"),
    );
    const wall = "2027-01-15T09:30";
    const instants = [
      "America/New_York",
      "America/Los_Angeles",
      "Pacific/Honolulu",
      "UTC",
    ].map((zone) => zonedLocalDateTimeToUtcDate(wall, zone)?.toISOString());
    expect(instants).toEqual([
      "2027-01-15T14:30:00.000Z",
      "2027-01-15T17:30:00.000Z",
      "2027-01-15T19:30:00.000Z",
      "2027-01-15T09:30:00.000Z",
    ]);
  });

  it("round-trips every unique minute of the change days", () => {
    for (const day of ["2027-03-14", "2027-11-07"]) {
      for (let minutes = 0; minutes < 24 * 60; minutes += 1) {
        const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
        const mm = String(minutes % 60).padStart(2, "0");
        const wall = `${day}T${hh}:${mm}`;
        const resolution = resolveZonedLocalDateTime(wall, NY);
        if (resolution.kind === "unique") {
          expect(formatInstantInZone(resolution.instant, NY)).toBe(wall);
        } else if (resolution.kind === "repeated") {
          expect(formatInstantInZone(resolution.earlier, NY)).toBe(wall);
          expect(formatInstantInZone(resolution.later, NY)).toBe(wall);
        } else {
          expect(day).toBe("2027-03-14");
          expect(hh).toBe("02");
        }
      }
    }
  });

  it.each([
    "",
    "2027-02-30T10:00",
    "2027-13-01T10:00",
    "2027-01-01T24:00",
    "2027-01-01T10:60",
    "2027-01-01T10:00:30",
    "2027-01-01",
    "0050-01-01T10:00",
  ])("rejects the malformed value %j", (wall) => {
    expect(resolveZonedLocalDateTime(wall, NY).kind).toBe("invalid");
  });

  it("rejects an unknown timezone", () => {
    expect(
      resolveZonedLocalDateTime("2027-01-01T10:00", "Mars/Base").kind,
    ).toBe("invalid");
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
