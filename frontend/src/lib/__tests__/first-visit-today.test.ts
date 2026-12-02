import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordFirstVisitToday } from "../use-first-visit-today";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

// Eastern midnight starting Thursday, Dec 3, 2026 (EST, UTC-5).
const EASTERN_MIDNIGHT = Date.parse("2026-12-03T05:00:00Z");
const MINUTE = 60_000;

describe("the once-a-day automatic claim popup (#146)", () => {
  // Run in a zone ahead of Eastern, where the local date changes hours before
  // the Eastern one.
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Asia/Tokyo";
  });
  afterAll(() => {
    process.env.TZ = originalTz;
  });

  it("shows on the first visit of the Eastern day and not again that day", () => {
    const storage = memoryStorage();
    const morning = EASTERN_MIDNIGHT - 15 * 60 * MINUTE; // Dec 2, 9:00 AM ET

    expect(recordFirstVisitToday(storage, "claim-popup", morning)).toBe(true);
    expect(storage.items.get("pheme:claim-popup")).toBe("2026-12-02");
    // A dismissal before claiming, then a refresh or a reopened tab that afternoon.
    expect(
      recordFirstVisitToday(storage, "claim-popup", morning + 6 * 60 * MINUTE),
    ).toBe(false);
  });

  it("uses the Eastern date, not the browser's", () => {
    const storage = memoryStorage();
    const lateEvening = EASTERN_MIDNIGHT - MINUTE; // Dec 2, 11:59 PM ET
    // Already Dec 3 in Tokyo, the browser's zone here.
    expect(new Date(lateEvening).getDate()).toBe(3);

    expect(recordFirstVisitToday(storage, "claim-popup", lateEvening)).toBe(
      true,
    );
    expect(storage.items.get("pheme:claim-popup")).toBe("2026-12-02");
  });

  it("shows again from Eastern midnight", () => {
    const storage = memoryStorage();
    expect(
      recordFirstVisitToday(storage, "claim-popup", EASTERN_MIDNIGHT - MINUTE),
    ).toBe(true);
    expect(
      recordFirstVisitToday(storage, "claim-popup", EASTERN_MIDNIGHT - 1),
    ).toBe(false);

    expect(
      recordFirstVisitToday(storage, "claim-popup", EASTERN_MIDNIGHT),
    ).toBe(true);
    expect(storage.items.get("pheme:claim-popup")).toBe("2026-12-03");
  });

  it("tracks each name separately", () => {
    const storage = memoryStorage();
    expect(recordFirstVisitToday(storage, "claim-popup")).toBe(true);
    expect(recordFirstVisitToday(storage, "streak-pop")).toBe(true);
  });

  it("never shows when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(recordFirstVisitToday(blocked, "claim-popup")).toBe(false);
  });
});
