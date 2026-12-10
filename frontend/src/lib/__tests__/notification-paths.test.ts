import { describe, expect, it } from "vitest";
import { notificationHref } from "@/lib/notification-paths";

const MARKET_ID = "0b6f9b9e-2f4c-4a63-9d0e-0f4c1d1c9a11";

describe("notificationHref", () => {
  it.each([
    ["full award metadata", { track: "oracle", tier: 2, badge_id: "b1" }],
    ["no metadata fields", {}],
    ["missing metadata", null],
    ["a market ID", { market_id: MARKET_ID, tier: 1 }],
  ])("opens Rewards for a badge award with %s", (_, metadata) => {
    expect(
      notificationHref({
        type: "badge_earned",
        metadata: metadata as Record<string, unknown>,
      }),
    ).toBe("/rewards");
  });

  it.each([
    "market_approved",
    "market_closed",
    "market_resolved",
    "payout_received",
    "resolution_reminder",
    "system",
  ])("opens the market for %s at its slug, or its ID", (type) => {
    const metadata = { market_id: MARKET_ID };
    expect(notificationHref({ type, metadata, market_slug: "buggy" })).toBe(
      "/markets/buggy",
    );
    expect(notificationHref({ type, metadata, market_slug: null })).toBe(
      `/markets/${MARKET_ID}`,
    );
  });

  it("opens the admin review queue for a review request", () => {
    expect(
      notificationHref({
        type: "market_submitted",
        metadata: { market_id: MARKET_ID },
        market_slug: "buggy",
      }),
    ).toBe(`/admin/review?marketId=${MARKET_ID}`);
  });

  it.each([
    ["a system notice with no market", "system", {}],
    ["a non-string market ID", "market_resolved", { market_id: 7 }],
    ["missing metadata", "system", null],
  ])("leaves %s as plain text", (_, type, metadata) => {
    expect(
      notificationHref({
        type,
        metadata: metadata as Record<string, unknown>,
      }),
    ).toBeNull();
  });
});
