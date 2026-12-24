"use client";

import { useState } from "react";
import {
  getMarketProbability,
  isMarketOpen,
} from "@/features/markets/market-model";
import { parseApiError } from "@/lib/api";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import type { BetSide, Market } from "@/lib/types";
import { BetForm } from "./bet-form";
import { usePlaceBet } from "./mutations";

export function BettingPanel({
  marketId,
  market,
  onError,
  onSuccess,
}: {
  marketId: string;
  market: Market;
  onError: (message: string | null) => void;
  onSuccess: (message: string | null) => void;
}) {
  const { user } = useMe();
  const { isDemo } = useSession();
  const placeBetMut = usePlaceBet(marketId);
  const [betAmount, setBetAmount] = useState("");

  function validateAmount(): number | null {
    const amount = Number(betAmount);
    if (!betAmount || Number.isNaN(amount) || amount <= 0) {
      onError("Enter a valid positive amount.");
      return null;
    }
    if (amount > user.tartan_coin_balance) {
      onError("Insufficient Tartan Coin balance.");
      return null;
    }
    return amount;
  }

  async function handleBet(side: BetSide) {
    onError(null);
    onSuccess(null);
    if (!isMarketOpen(market)) return;
    const amount = validateAmount();
    if (amount === null) return;
    try {
      await placeBetMut.mutateAsync({ side, amount });
      onSuccess(`Placed ${amount} on ${side}!`);
      setBetAmount("");
    } catch (err) {
      onError(parseApiError(err, "Failed to place bet.").message);
    }
  }

  if (market.market_type === "multichoice") {
    return (
      <p className="text-sm text-muted-foreground">
        Only binary YES/NO markets are supported for betting.
      </p>
    );
  }
  if (isDemo) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in with your CMU email address to place a bet.
      </p>
    );
  }
  if (user.id === market.creator_id) {
    return (
      <p className="text-sm text-muted-foreground">
        As the market creator, you cannot place bets on this market. You will be
        able to propose a resolution once the market closes.
      </p>
    );
  }
  return (
    <BetForm
      balance={user.tartan_coin_balance}
      amount={betAmount}
      onAmountChange={(value) => {
        setBetAmount(value);
        onError(null);
        onSuccess(null);
      }}
      yesPool={market.yes_pool_total}
      noPool={market.no_pool_total}
      probability={getMarketProbability(market)}
      betting={placeBetMut.isPending}
      onBet={handleBet}
    />
  );
}
