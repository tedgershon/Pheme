import { describe, expect, it } from "vitest";
import {
  formatCountdown,
  isProposer,
  resolutionStage,
} from "@/lib/resolution-stage";
import type { Market } from "@/lib/types";

const CLOSE_WINDOW = "2026-12-01T00:00:00Z"; // legacy window SQL sets on close
const DISPUTE = "2026-12-05T00:00:00Z";
const COMMUNITY = "2026-12-03T00:00:00Z";
const VOTING = "2026-12-07T00:00:00Z";

function market(fields: Partial<Market>): Market {
  return {
    id: "m",
    status: "closed",
    resolution_window_end: CLOSE_WINDOW,
    ...fields,
  } as Market;
}

describe("resolutionStage", () => {
  it("treats a closed market as awaiting the creator, whatever the legacy window says", () => {
    expect(resolutionStage(market({}))).toMatchObject({
      kind: "awaiting_decision",
      deadline: null,
      voteFeed: null,
      acceptsVotes: false,
      paysVoterReward: false,
    });
  });

  it.each([
    ["creator", null],
    ["admin", "admin-1"],
  ])(
    "reads a %s proposal by its dispute deadline, not an old community window",
    (proposer, adminId) => {
      const stage = resolutionStage(
        market({
          status: "pending_resolution",
          proposed_outcome: "YES",
          admin_proposer_id: adminId,
          dispute_deadline: DISPUTE,
          resolution_window_end: CLOSE_WINDOW,
        }),
      );
      expect(stage).toMatchObject({
        kind: "proposal",
        deadline: DISPUTE,
        proposer,
        voteFeed: null,
        acceptsVotes: false,
        paysVoterReward: false,
      });
    },
  );

  it("does not borrow the legacy window when a proposal has no dispute deadline", () => {
    const stage = resolutionStage(
      market({ status: "pending_resolution", proposed_outcome: "NO" }),
    );
    expect(stage?.deadline).toBeNull();
  });

  it("reads a delegated vote by its fresh community window and pays voters", () => {
    const stage = resolutionStage(
      market({
        status: "pending_resolution",
        proposed_outcome: null,
        resolution_window_end: COMMUNITY,
        dispute_deadline: DISPUTE,
      }),
    );
    expect(stage).toMatchObject({
      kind: "community",
      deadline: COMMUNITY,
      voteFeed: "community",
      acceptsVotes: true,
      paysVoterReward: true,
    });
  });

  it("reads a disputed proposal by its voting deadline and pays no voter reward", () => {
    const stage = resolutionStage(
      market({
        status: "disputed",
        proposed_outcome: "YES",
        dispute_deadline: DISPUTE,
        resolution_window_end: COMMUNITY,
        voting_ends_at: VOTING,
      }),
    );
    expect(stage).toMatchObject({
      kind: "disputed",
      deadline: VOTING,
      voteFeed: "dispute",
      acceptsVotes: true,
      paysVoterReward: false,
    });
  });

  it.each(["open", "pending_review", "admin_review", "resolved", "denied"])(
    "has no resolution stage for %s",
    (status) => {
      expect(
        resolutionStage(market({ status: status as Market["status"] })),
      ).toBeNull();
    },
  );
});

describe("isProposer", () => {
  it("names the admin for an admin proposal, so the creator may file a concern", () => {
    const admin = { creator_id: "c", admin_proposer_id: "a" };
    expect(isProposer(admin, "a")).toBe(true);
    expect(isProposer(admin, "c")).toBe(false);
  });

  it("names the creator for a creator proposal", () => {
    const own = { creator_id: "c", admin_proposer_id: null };
    expect(isProposer(own, "c")).toBe(true);
    expect(isProposer(own, "other")).toBe(false);
  });
});

describe("formatCountdown", () => {
  const now = Date.parse("2026-12-05T00:00:00Z");
  it("counts down and flags the last hour", () => {
    expect(formatCountdown("2026-12-05T02:03:04Z", now)).toEqual({
      text: "2h 3m 4s",
      urgent: false,
      expired: false,
    });
    expect(formatCountdown("2026-12-05T00:30:00Z", now)?.urgent).toBe(true);
  });
  it("expires at the deadline", () => {
    expect(formatCountdown("2026-12-05T00:00:00Z", now)).toEqual({
      text: "Expired",
      urgent: false,
      expired: true,
    });
  });

  it.each([null, "invalid"])("has no countdown for %s", (deadline) => {
    expect(formatCountdown(deadline, now)).toBeNull();
  });
});
