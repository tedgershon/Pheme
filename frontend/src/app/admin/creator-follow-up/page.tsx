"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { fullTimestamp } from "@/features/admin/dashboard/admin-dashboard";
import { parseApiError } from "@/lib/api";
import { marketPath } from "@/lib/market-paths";
import { useProposeOverdueResolution } from "@/lib/query/mutations/admin";
import { creatorFollowUpQuery } from "@/lib/query/queries/admin";
import { useMe } from "@/lib/query/queries/auth";

const PAGE_SIZE = 20;

export default function CreatorFollowUpPage() {
  const router = useRouter();
  const { user } = useMe();
  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const proposal = useProposeOverdueResolution();
  const queue = useQuery({
    ...creatorFollowUpQuery(page * PAGE_SIZE, PAGE_SIZE),
    enabled: isAdmin,
  });
  const total = queue.data?.total;

  useEffect(() => {
    if (!isAdmin) router.replace("/");
  }, [isAdmin, router]);
  useEffect(() => {
    if (total !== undefined && page > 0 && page * PAGE_SIZE >= total) {
      setPage(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
    }
  }, [total, page]);

  if (!isAdmin) return null;
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Creator follow-up</h1>
        <p className="text-sm text-muted-foreground">
          Binary markets still waiting for a proposal or community vote 72 hours
          after betting closed. Oldest first.
        </p>
      </header>
      {result && <output>{result}</output>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {queue.isError && (
        <div className="flex items-center gap-2">
          <p role="alert">Couldn&apos;t refresh the follow-up queue.</p>
          <Button variant="outline" onClick={() => queue.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {queue.isPending && <output>Loading markets…</output>}
      {total === 0 && !queue.isError && (
        <p>No markets need creator follow-up.</p>
      )}
      <ul className="space-y-3">
        {queue.data?.items.map((market) => (
          <li
            key={market.id}
            className="space-y-3 rounded-xl border bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Link
                  className="font-semibold hover:underline"
                  href={marketPath(market)}
                >
                  {market.title}
                </Link>
                <p className="text-sm text-muted-foreground">
                  Betting closed {fullTimestamp(market.close_at)}
                </p>
              </div>
              {editing !== market.id && (
                <Button
                  variant="outline"
                  disabled={proposal.isPending}
                  onClick={() => {
                    setEditing(market.id);
                    setError("");
                    setResult("");
                  }}
                >
                  Propose outcome
                </Button>
              )}
            </div>
            {editing === market.id && (
              <form
                className="space-y-3 border-t pt-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const outcome = data.get("outcome");
                  const evidence = String(data.get("evidence") ?? "").trim();
                  if (outcome !== "YES" && outcome !== "NO") return;
                  if (!evidence) {
                    setError("Enter the evidence for this outcome.");
                    return;
                  }
                  setError("");
                  try {
                    await proposal.mutateAsync({
                      marketId: market.id,
                      outcome,
                      evidence,
                    });
                    setEditing(null);
                    setResult(
                      `Proposed ${outcome} for “${market.title}”. The creator has been notified and the 24-hour dispute window is open.`,
                    );
                  } catch (err) {
                    setError(
                      parseApiError(err, "Could not propose an outcome.")
                        .message,
                    );
                  }
                }}
              >
                <p>
                  <strong>Resolution criteria</strong> ·{" "}
                  {market.resolution_criteria}
                </p>
                <fieldset disabled={proposal.isPending} className="space-y-3">
                  <legend className="font-medium">Proposed outcome</legend>
                  <div className="flex gap-4">
                    {(["YES", "NO"] as const).map((side) => (
                      <label key={side}>
                        <input
                          type="radio"
                          name="outcome"
                          value={side}
                          required
                        />{" "}
                        {side}
                      </label>
                    ))}
                  </div>
                  <label className="block">
                    Evidence
                    <textarea
                      name="evidence"
                      required
                      maxLength={1000}
                      rows={3}
                      className="mt-1 block w-full rounded-md border bg-background p-2"
                    />
                  </label>
                  <p className="text-sm text-muted-foreground">
                    Submitting notifies the creator and opens a public 24-hour
                    dispute window.
                  </p>
                  <div className="flex gap-2">
                    <Button type="submit">Submit proposal</Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </fieldset>
              </form>
            )}
          </li>
        ))}
      </ul>
      {total !== undefined && total > PAGE_SIZE && (
        <nav aria-label="Follow-up pages" className="flex items-center gap-3">
          <Button
            variant="outline"
            disabled={page === 0 || proposal.isPending}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span>
            Page {page + 1} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <Button
            variant="outline"
            disabled={(page + 1) * PAGE_SIZE >= total || proposal.isPending}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
