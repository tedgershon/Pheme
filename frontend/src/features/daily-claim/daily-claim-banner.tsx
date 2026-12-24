"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { TartanCoin } from "@/components/tartan-coin";
import { Button } from "@/components/ui/button";
import { StreakPill } from "@/features/streaks/streak-pill";
import { useMe } from "@/lib/query/queries/auth";
import { useUiStore } from "@/lib/stores/uiStore";
import { DAILY_CLAIM_FULL } from "./daily-claim";
import { useDailyClaimState } from "./use-daily-claim-state";

/**
 * The bar under the navbar. One of two places to claim; "Claim now" opens the
 * daily claim popup. Hidden once claimed or at the 5,000-coin cap.
 */
export function DailyClaimBanner() {
  const { user } = useMe();
  const claim = useDailyClaimState();
  const openClaim = useUiStore((s) => s.setClaimModalOpen);
  const [dismissed, setDismissed] = useState(false);

  if (claim.kind !== "available" || dismissed) return null;

  const message =
    claim.amount === DAILY_CLAIM_FULL
      ? "Claim 1,000 daily Tartan Coins!"
      : "Claim your daily Tartan Coins!";

  return (
    <div className="relative isolate border-b border-primary/20 bg-primary/10">
      <div className="mx-auto flex min-h-14 max-w-7xl items-center justify-center gap-3 px-12 py-2.5">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
          <TartanCoin size={20} />
          <p className="text-sm font-semibold text-brand-tint-foreground">
            {message}
          </p>
          {user.current_streak != null && user.current_streak > 0 && (
            <StreakPill days={user.current_streak} />
          )}
          <Button
            className="h-[34px] w-28 px-4"
            onClick={() => openClaim(true)}
          >
            Claim now
          </Button>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss"
          className="absolute top-1/2 right-4 -translate-y-1/2 rounded-md p-1 text-brand-tint-foreground opacity-60 transition-opacity hover:opacity-100"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
