"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Check, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useCanClaim } from "@/components/daily-claim-banner";
import { StreakFlame } from "@/components/streak-pill";
import { TartanCoin } from "@/components/tartan-coin";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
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
 */
export function DailyClaimModal() {
  const { user } = useMe();
  const canClaim = useCanClaim();
  const open = useUiStore((s) => s.claimModalOpen);
  const setOpen = useUiStore((s) => s.setClaimModalOpen);
  const claim = useClaimDaily();
  const [claimed, setClaimed] = useState<{ amount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Portfolio has its own claim button, so the popup never covers it there.
  const pathname = usePathname();
  const firstVisit = useFirstVisitToday(
    "claim-popup",
    canClaim && pathname !== "/portfolio",
  );

  useEffect(() => {
    if (firstVisit) setOpen(true);
  }, [firstVisit, setOpen]);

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

  const amount = claimed?.amount ?? user.claim_amount;
  const streak = user.current_streak;
  const best = user.longest_streak;

  async function handleClaim() {
    setError(null);
    try {
      await claim.mutateAsync();
      setClaimed({ amount });
    } catch (err) {
      setError(
        parseApiError(err, "Could not claim right now. Try again later.")
          .message,
      );
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-[#0a0f1f]/40 transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-[70] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[20px] bg-card text-card-foreground shadow-[0_24px_48px_-12px_rgba(10,15,31,0.24)] outline-none transition-[opacity,scale] duration-[240ms] ease-out data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-150 data-[starting-style]:scale-96 data-[starting-style]:opacity-0">
          <div className="relative flex flex-col items-center gap-3.5 bg-feature-ink px-6 pt-7 pb-6 text-center">
            <Dialog.Close
              aria-label="Close"
              className="absolute top-4 right-4 rounded-md p-0.5 text-white/80 transition-colors hover:text-white"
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
              {claimed ? "CLAIMED" : "DAILY COINS"}
            </p>
            <Dialog.Title className="text-[26px] leading-8 font-extrabold tracking-[-0.025em] text-white">
              {claimed
                ? `+${amount.toLocaleString()} Tartan Coins`
                : `${amount.toLocaleString()} Tartan Coins are ready`}
            </Dialog.Title>
            <Dialog.Description className="text-sm leading-5 text-[#b9c3d3]">
              {claimed
                ? `Balance ${user.tartan_coin_balance.toLocaleString()}. Go put them to work.`
                : "Free to claim once a day. Spend them on your next call."}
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
            {error && (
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
                disabled={claim.isPending}
              >
                {claim.isPending ? (
                  <Spinner className="size-4" />
                ) : (
                  `Claim ${amount.toLocaleString()} Tartan Coins`
                )}
              </Button>
            )}
            {streak != null && streak > 0 && (
              <p className="text-xs leading-4 font-medium text-muted-foreground">
                {claimed
                  ? `See you tomorrow for day ${streak + 1}. Visit before midnight ET.`
                  : `Come back tomorrow to make it ${streak + 1} days in a row.`}
              </p>
            )}
            <Dialog.Close className="text-[13px] leading-[18px] font-semibold text-muted-foreground transition-colors hover:text-foreground">
              {claimed ? "Close" : "Maybe later"}
            </Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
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
