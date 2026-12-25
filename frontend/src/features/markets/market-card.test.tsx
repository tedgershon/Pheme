import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Market } from "@/lib/types";
import { MarketStatusBadge } from "./market-card";

it.each([
  ["YES", "Proposed Yes"],
  ["NO", "Proposed No"],
  [null, "Community Resolution"],
] as const)(
  "labels pending resolution with proposed outcome %s",
  (outcome, label) => {
    const market = {
      status: "pending_resolution",
      proposed_outcome: outcome,
    } as Market;
    expect(
      renderToStaticMarkup(<MarketStatusBadge market={market} />),
    ).toContain(label);
  },
);
