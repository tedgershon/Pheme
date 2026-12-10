"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useIsFetching } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDailyClaimState } from "@/components/daily-claim-banner";
import { StreakFlame } from "@/components/streak-pill";
import { TartanCoin } from "@/components/tartan-coin";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import {
  CAP_REACHED_MESSAGE,
  type DailyClaimState,
  spendForFullClaimMessage,
} from "@/lib/daily-claim";
import { queryKeys } from "@/lib/query/keys";
import { useClaimDaily } from "@/lib/query/mutations/auth";
import { useMe } from "@/lib/query/queries/auth";
import { useUiStore } from "@/lib/stores/uiStore";
import { streakWeek } from "@/lib/streak";
import { useFirstVisitToday } from "@/lib/use-first-visit-today";
import { cn } from "@/lib/utils";

/**
 * Daily claim popup: today's coins next to the private visit streak (#117).
 * Opens from the banner's "Claim now" and once on the first visit of each
 * Eastern day while a claim is available. The streak never awards coins.
 * The header's × (or Escape) is the only way to dismiss it (#146); a dismissal
 * holds for the rest of the Eastern day because the automatic prompt is
 * recorded when shown, and the coins stay claimable from the banner or
 * Portfolio. If the account stops being able to claim while it is open (the
 * day's claim was used elsewhere, or the balance reached the 5,000 cap), it
 * says why and its claim button is disabled (#183).
 */
export function DailyClaimModal() {
  const { user } = useMe();
  const state = useDailyClaimState();
  const canClaim = state.kind === "available";
  const open = useUiStore((s) => s.claimModalOpen);
  const setOpen = useUiStore((s) => s.setClaimModalOpen);
  const claim = useClaimDaily();
  const [claimed, setClaimed] = useState<{ amount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState<DailyClaimState | null>(null);
  // Portfolio has its own claim button, so the popup never covers it there.
  const pathname = usePathname();
  // The automatic prompt (and today's marker) waits for the server's account:
  // a refetch in flight means the cached claim state may be about to change.
  const accountSettled = useIsFetching({ queryKey: queryKeys.me }) === 0;
  const firstVisit = useFirstVisitToday(
    "claim-popup",
    canClaim && accountSettled && pathname !== "/portfolio",
  );

  // Opens at most once per page load, and only while a claim is available.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!firstVisit || !canClaim || autoOpened.current) return;
    autoOpened.current = true;
    setOpen(true);
  }, [firstVisit, canClaim, setOpen]);

  // Reset the claimed view once the popup has closed.
  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setClaimed(null);
      setError(null);
    }
  }

  // Stay mounted while open: claiming flips canClaim before the claimed view shows.
  if (!canClaim && !claimed && !open) return null;

  const streak = user.current_streak;
  const best = user.longest_streak;
  // A claim in flight keeps the offer it was made from: the cache already
  // says "claimed" while the account refetches, before the success view.
  const shown = claiming ?? state;
  const copy = claimed
    ? {
        eyebrow: "CLAIMED",
        title: `+${claimed.amount.toLocaleString()} Tartan Coins`,
        description: `Balance ${user.tartan_coin_balance.toLocaleString()}. Go put them to work.`,
      }
    : promptCopy(shown);

  async function handleClaim() {
    // The button is disabled in these cases too; never send a claim that
    // cannot succeed, or a second one while the first is in flight.
    if (state.kind !== "available" || claim.isPending) return;
    const { amount } = state;
    setError(null);
    setClaiming(state);
    try {
      await claim.mutateAsync();
      setClaimed({ amount });
    } catch (err) {
      setError(
        parseApiError(err, "Could not claim right now. Try again later.")
          .message,
      );
    } finally {
      setClaiming(null);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-[#0a0f1f]/40 transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-[70] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-[20px] bg-card text-card-foreground shadow-[0_24px_48px_-12px_rgba(10,15,31,0.24)] outline-none transition-[opacity,scale] duration-[240ms] ease-out data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-150 data-[starting-style]:scale-96 data-[starting-style]:opacity-0">
          <div className="relative flex flex-col items-center gap-3.5 bg-feature-ink px-6 pt-7 pb-6 text-center">
            {/* The only close control. A 44px target, centred where the 18px icon always sat. */}
            <Dialog.Close
              aria-label="Close"
              className="absolute top-[5px] right-[5px] flex size-11 items-center justify-center rounded-lg text-white/80 outline-none transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <X className="size-[18px]" />
            </Dialog.Close>
            <div className="flex size-[72px] items-center justify-center rounded-full border-2 border-gold bg-[#2b3c58]">
              {claimed ? (
                <Check
                  aria-hidden="true"
                  className="size-8 text-gold"
                  strokeWidth={2.5}
                />
              ) : (
                <TartanCoin size={44} />
              )}
            </div>
            <p className="text-[11px] leading-[14px] font-extrabold tracking-[0.12em] text-gold">
              {copy.eyebrow}
            </p>
            <Dialog.Title className="text-[26px] leading-8 font-extrabold tracking-[-0.025em] text-white">
              {copy.title}
            </Dialog.Title>
            <Dialog.Description className="text-sm leading-5 text-[#b9c3d3]">
              {copy.description}
            </Dialog.Description>
            {streak != null && streak > 0 && (
              <StreakWeek
                current={streak}
                best={best}
                popToday={claimed !== null}
              />
            )}
          </div>

          <div className="flex flex-col items-center gap-3 px-6 py-5 text-center">
            {/* Once the account shows why it cannot claim, that view explains it. */}
            {error && canClaim && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {claimed ? (
              <Link
                href="/markets"
                onClick={() => handleOpenChange(false)}
                className={cn(buttonVariants(), "h-12 w-full text-sm")}
              >
                Make a prediction
              </Link>
            ) : (
              <Button
                className="h-12 w-full"
                onClick={handleClaim}
                disabled={!canClaim || claim.isPending}
              >
                {claim.isPending ? (
                  <Spinner className="size-4" />
                ) : (
                  claimActionLabel(state)
                )}
              </Button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The popup's heading text before a claim succeeds, by claim state. */
function promptCopy(state: DailyClaimState) {
  const eyebrow = "DAILY COINS";
  switch (state.kind) {
    case "available":
      return {
        eyebrow,
        title: `${state.amount.toLocaleString()} Tartan Coins are ready`,
        description: "Free to claim once a day. Spend them on your next call.",
      };
    case "cap":
      return {
        eyebrow,
        title: "Daily claim cap reached",
        description: `${CAP_REACHED_MESSAGE} ${spendForFullClaimMessage(state.spendForFullClaim)}`,
      };
    case "claimed":
      return {
        eyebrow,
        title: "Today's coins are claimed",
        description:
          "Daily Tartan Coins can be claimed once a day. The next claim opens at midnight Eastern.",
      };
    case "unavailable":
      return {
        eyebrow,
        title: "Daily coins are unavailable",
        description: "There are no daily Tartan Coins to claim right now.",
      };
  }
}

function claimActionLabel(state: DailyClaimState): string {
  switch (state.kind) {
    case "available":
      return `Claim ${state.amount.toLocaleString()} Tartan Coins`;
    case "cap":
      return "At the claim cap";
    case "claimed":
      return "Claimed today";
    case "unavailable":
      return "Claim unavailable";
  }
}

function StreakWeek({
  current,
  best,
  popToday,
}: {
  current: number;
  best: number | null;
  popToday: boolean;
}) {
  const days = streakWeek(current);
  return (
    <div className="w-full space-y-3 rounded-[14px] bg-[#2b3c58] px-4 py-3.5 text-left">
      <div className="flex items-center gap-2">
        <StreakFlame className="size-[18px]" />
        <p className="text-[15px] leading-5 font-bold text-white">
          {current}-day visit streak
        </p>
        {best != null && (
          <p className="ml-auto text-xs leading-4 font-semibold text-[#b9c3d3]">
            Best {best}
          </p>
        )}
      </div>
      <ol className="flex items-start justify-between" aria-label="This week">
        {days.map((day, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed seven-day row
            key={i}
            className="flex flex-col items-center gap-1.5"
          >
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-full",
                day.isToday
                  ? "border-2 border-gold bg-brand-accent"
                  : day.visited
                    ? "bg-gold"
                    : "border border-[#b9c3d3] opacity-60",
              )}
            >
              {(day.visited || day.isToday) && (
                <StreakFlame
                  className={cn(
                    day.isToday
                      ? "fill-white text-white"
                      : "fill-[#7a4a00] text-[#7a4a00]",
                    day.isToday && popToday && "motion-safe:animate-streak-pop",
                  )}
                />
              )}
            </span>
            <span
              className={cn(
                "text-[10px] leading-3",
                day.isToday
                  ? "font-extrabold text-white"
                  : "font-semibold text-[#b9c3d3]",
              )}
            >
              {day.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
