"use client";

import { TartanCoin } from "@/components/tartan-coin";
import { Button } from "@/components/ui/button";
import type { BetSide } from "@/lib/types";

const QUICK_AMOUNTS = [100, 500, 1000];

/**
 * What a winning stake of `amount` pays back if the market settled now: the
 * stake's share of the winning pool times the whole pool, as
 * private.settle_binary_market computes it.
 */
export function estimatePayout(
  amount: number,
  sidePool: number,
  otherPool: number,
): number {
  if (amount <= 0) return 0;
  return Math.floor(
    (amount * (sidePool + otherPool + amount)) / (sidePool + amount),
  );
}

/** Amount field, quick picks, Yes/No buttons and payout estimates. */
export function BetForm({
  balance,
  amount,
  onAmountChange,
  yesPool,
  noPool,
  probability,
  betting,
  onBet,
}: {
  balance: number;
  amount: string;
  onAmountChange: (value: string) => void;
  yesPool: number;
  noPool: number;
  probability: number;
  betting: boolean;
  onBet: (side: BetSide) => void;
}) {
  const value = Number(amount);
  const valid = amount !== "" && Number.isFinite(value) && value > 0;

  function add(step: number) {
    const next = (valid ? value : 0) + step;
    onAmountChange(String(Math.min(next, balance)));
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        Your balance: <TartanCoin size={12} />
        <span className="font-medium text-foreground tabular-nums">
          {balance.toLocaleString()}
        </span>
      </p>
      <label className="flex h-[38px] items-center gap-2 rounded-lg border border-foreground bg-card pr-4 pl-3 focus-within:ring-2 focus-within:ring-primary/30">
        <TartanCoin size={14} />
        <span className="sr-only">Bet amount</span>
        <input
          type="number"
          inputMode="numeric"
          placeholder="Amount"
          min={1}
          value={amount}
          onChange={(e) => onAmountChange(e.target.value)}
          className="w-full bg-transparent text-sm font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground"
        />
      </label>
      <div className="grid grid-cols-4 gap-1.5">
        {QUICK_AMOUNTS.map((step) => (
          <button
            key={step}
            type="button"
            onClick={() => add(step)}
            className="rounded-lg border border-border bg-muted py-[5px] text-xs leading-4 font-semibold transition-[transform,background-color] duration-100 ease-out hover:bg-accent active:scale-[0.97]"
          >
            +{step.toLocaleString()}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onAmountChange(String(balance))}
          className="rounded-lg border border-border bg-muted py-[5px] text-xs leading-4 font-semibold transition-[transform,background-color] duration-100 ease-out hover:bg-accent active:scale-[0.97]"
        >
          Max
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 pb-1">
        <Button
          className="h-14 bg-success text-base text-background [box-shadow:0_4px_0_#123030] hover:bg-success/90 active:[box-shadow:0_2px_0_#123030]"
          onClick={() => onBet("YES")}
          disabled={betting}
        >
          Yes {probability}%
        </Button>
        <Button
          className="h-14 bg-danger text-base text-background [box-shadow:0_4px_0_#5e0b14] hover:bg-danger/90 active:[box-shadow:0_2px_0_#5e0b14]"
          onClick={() => onBet("NO")}
          disabled={betting}
        >
          No {100 - probability}%
        </Button>
      </div>
      <dl className="space-y-1.5 rounded-lg bg-background px-3 py-2.5">
        {(
          [
            [
              "Yes",
              estimatePayout(valid ? value : 0, yesPool, noPool),
              "text-success",
            ],
            [
              "No",
              estimatePayout(valid ? value : 0, noPool, yesPool),
              "text-danger",
            ],
          ] as const
        ).map(([side, payout, tone]) => (
          <div key={side} className="flex items-center gap-1">
            <dt className="flex-1 text-xs leading-4 font-medium text-muted-foreground">
              Est. payout if {side} wins
            </dt>
            <TartanCoin size={12} />
            <dd
              className={`text-[13px] leading-[18px] font-bold tabular-nums ${tone}`}
            >
              {valid ? `≈ ${payout.toLocaleString()}` : "–"}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-[11px] leading-[14px] text-muted-foreground">
        Estimates use the current pools and change as others bet.
      </p>
    </div>
  );
}
