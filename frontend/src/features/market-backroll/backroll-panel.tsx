"use client";

import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Confirmation } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { parseApiError } from "@/lib/api";
import { useMe } from "@/lib/query/queries/auth";
import type { Market } from "@/lib/types";
import {
  type BackrollRecord,
  backrollSummary,
  marketBackroll,
  responseBackroll,
} from "./backroll";
import { useBackrollMarket } from "./mutations";

export function BackrollPanel({
  market,
  onConfirmRequest,
}: {
  market: Market;
  onConfirmRequest: (confirmation: Confirmation) => void;
}) {
  const { user } = useMe();
  const backrollMut = useBackrollMarket();
  const [backrollDate, setBackrollDate] = useState("");
  const [backrollClose, setBackrollClose] = useState(true);
  // Shown until the refetched market carries the stored record.
  const [backrollResult, setBackrollResult] = useState<BackrollRecord | null>(
    null,
  );
  const [backrollError, setBackrollError] = useState<string | null>(null);

  const isAdmin = user.role === "admin" || user.role === "super_admin";
  // A market is backrolled once; the stored record survives refresh and is
  // what other admins see.
  const completedBackroll = marketBackroll(market) ?? backrollResult;
  const backrolling = backrollMut.isPending;

  async function executeBackroll() {
    if (!backrollDate || completedBackroll) return;
    setBackrollError(null);
    try {
      const result = await backrollMut.mutateAsync({
        marketId: market.id,
        body: {
          cutoff_date: new Date(backrollDate).toISOString(),
          close_market: backrollClose,
        },
      });
      setBackrollResult(responseBackroll(result));
    } catch (err) {
      setBackrollError(parseApiError(err, "Backroll failed.").message);
    }
  }

  // The dialog keeps the action it was opened with, and the market or the form
  // can change before it is confirmed.
  const latestBackroll = useRef(executeBackroll);
  useEffect(() => {
    latestBackroll.current = executeBackroll;
  });

  function requestBackroll() {
    onConfirmRequest({
      title: "Confirm Backroll",
      message:
        "This will cancel all bets placed after the specified date and refund " +
        "those users. This action cannot be undone.",
      confirmLabel: "Execute Backroll",
      onConfirm: () => latestBackroll.current(),
    });
  }

  // Hidden here, not unmounted by the page, so a role preview keeps the input.
  if (!isAdmin || market.status === "resolved") return null;

  return (
    <Card size="sm">
      <CardHeader className="pb-0">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <AlertTriangle className="size-4 text-warning" />
          Admin Backroll
        </span>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {completedBackroll
            ? "This market has been backrolled. A market can be backrolled only once."
            : "Cancel all bets placed after a cutoff date and refund those users. A market can be backrolled only once, and this cannot be undone."}
        </p>
        {backrollError && (
          <p role="alert" className="text-xs font-medium text-danger">
            {backrollError}
          </p>
        )}
        {completedBackroll ? (
          <output className="block space-y-0.5 text-xs">
            <span className="block font-medium text-success">
              {backrollSummary(completedBackroll)}
            </span>
            <span className="block text-muted-foreground">
              Cutoff:{" "}
              {new Date(completedBackroll.cutoffAt).toLocaleString("en-US", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
          </output>
        ) : (
          <>
            <div className="space-y-1">
              <label
                htmlFor="backroll-date"
                className="text-xs font-medium text-muted-foreground"
              >
                Cutoff Date/Time
              </label>
              <input
                id="backroll-date"
                type="datetime-local"
                value={backrollDate}
                onChange={(e) => setBackrollDate(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-4 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={backrollClose}
                onChange={(e) => setBackrollClose(e.target.checked)}
                className="rounded border-border"
              />
              Also close market at cutoff date
            </label>
          </>
        )}
        <Button
          variant="destructive"
          className="w-full"
          onClick={requestBackroll}
          disabled={backrolling || !backrollDate || completedBackroll !== null}
        >
          {backrolling
            ? "Processing..."
            : completedBackroll
              ? "Backroll Complete"
              : "Execute Backroll"}
        </Button>
      </CardContent>
    </Card>
  );
}
