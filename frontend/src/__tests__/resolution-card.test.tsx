import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PendingResolutionList } from "@/components/pending-resolution-list";
import { ResolutionCard } from "@/components/resolution-card";
import { queryKeys } from "@/lib/query/keys";
import type { CallerVoteTally, Market } from "@/lib/types";

const HOUR = 3_600_000;
const iso = (hours: number) =>
  new Date(Date.now() + hours * HOUR).toISOString();

function market(fields: Partial<Market>): Market {
  return {
    id: "m1",
    slug: "will-it-rain",
    title: "Will it rain?",
    status: "pending_resolution",
    creator_id: "creator",
    categories: [],
    yes_pool_total: 600,
    no_pool_total: 400,
    // SQL fills this on close, so every track can carry an old value.
    resolution_window_end: iso(-30),
    ...fields,
  } as Market;
}

function render(
  m: Market,
  userId: string,
  isDemo = false,
  tally: CallerVoteTally = { yes: 0, no: 0, vote: null },
) {
  const client = new QueryClient();
  client.setQueryData(queryKeys.communityVotes(m.id), tally);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ResolutionCard market={m} userId={userId} isDemo={isDemo} />
    </QueryClientProvider>,
  );
}

const proposal = (fields: Partial<Market> = {}) =>
  market({
    proposed_outcome: "YES",
    dispute_deadline: iso(19.5),
    ...fields,
  });

describe("resolution card stages", () => {
  it("counts a proposal down to its dispute deadline and links to the concern flow", () => {
    const html = render(proposal(), "member");
    expect(html).toContain('data-stage="proposal"');
    expect(html).toMatch(/Concerns close in 19h/);
    expect(html).not.toContain("Expired");
    expect(html).toContain("Review and file a concern");
    expect(html).toContain('href="/markets/will-it-rain"');
    expect(html).not.toContain("Vote Yes");
    expect(html).not.toContain("Voter reward");
    expect(html).not.toContain("Loading votes");
  });

  it("lets the creator of an admin proposal file a concern but not its proposer", () => {
    const admin = proposal({ admin_proposer_id: "admin-1" });
    expect(render(admin, "creator")).toContain("Review and file a concern");
    const asProposer = render(admin, "admin-1");
    expect(asProposer).toContain("you cannot file a concern");
    expect(asProposer).not.toContain("Review and file a concern");
  });

  it("stops a creator filing against their own proposal", () => {
    expect(render(proposal(), "creator")).toContain(
      "you cannot file a concern",
    );
  });

  it("keeps a signed-out visitor reading, with a sign-in note", () => {
    const html = render(proposal(), "", true);
    expect(html).toContain(
      "Sign in with your CMU email address to file a concern.",
    );
    expect(html).not.toContain("Review and file a concern");
  });

  it("shows an elapsed dispute window as closed", () => {
    const html = render(proposal({ dispute_deadline: iso(-1) }), "member");
    expect(html).toContain("Expired");
    expect(html).toContain("The window for concerns has closed.");
    expect(html).not.toContain("Review and file a concern");
    expect(html).not.toContain("Open to concerns");
  });

  it("does not turn a missing dispute deadline into the old community window", () => {
    const html = render(proposal({ dispute_deadline: null }), "member");
    expect(html).toContain("Concern deadline unavailable");
    expect(html).not.toContain("Expired");
    expect(html).not.toContain("Review and file a concern");
  });

  it("counts a community vote to its window, offers votes and pays voters", () => {
    const html = render(
      market({ proposed_outcome: null, resolution_window_end: iso(9.5) }),
      "member",
    );
    expect(html).toContain('data-stage="community"');
    expect(html).toMatch(/Community vote ends in 9h/);
    expect(html).toContain("Vote Yes");
    expect(html).toContain("40 (4% of pool)");
  });

  it("shows the API's complete community tally and the caller's own vote", () => {
    const html = render(
      market({ proposed_outcome: null, resolution_window_end: iso(9.5) }),
      "member",
      false,
      { yes: 1200, no: 400, vote: "NO" },
    );
    expect(html).toContain("1200 Yes votes, 400 No votes");
    expect(html).toContain("You voted No");
    expect(html).not.toContain("Vote Yes");
  });

  it("counts a dispute to its voting deadline and pays no voter reward", () => {
    const html = render(
      market({
        status: "disputed",
        proposed_outcome: "YES",
        dispute_deadline: iso(-30),
        voting_ends_at: iso(39.5),
      }),
      "member",
      true,
    );
    expect(html).toContain('data-stage="disputed"');
    expect(html).toContain("Under Dispute");
    expect(html).toMatch(/Dispute vote ends in 39h/);
    expect(html).not.toContain("Voter reward");
  });
});

describe("Home pending list", () => {
  it("picks the dispute deadline for a proposal and the window for a community vote", () => {
    const html = renderToStaticMarkup(
      <PendingResolutionList
        markets={[
          proposal({ id: "p", title: "Proposal market" }),
          market({
            id: "c",
            title: "Community market",
            proposed_outcome: null,
            resolution_window_end: iso(48.5),
          }),
        ]}
      />,
    );
    expect(html).toContain("Disputes close · 19h left");
    expect(html).toContain("Community vote");
    expect(html).toContain("2d left");
  });
});
