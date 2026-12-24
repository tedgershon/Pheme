"use client";

import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import type { Bet, MarketOption } from "@/lib/types";
import { cn } from "@/lib/utils";

export function RecentActivity({
  bets,
  loading,
  options,
}: {
  bets: Bet[] | undefined;
  loading: boolean;
  options: MarketOption[];
}) {
  const { user } = useMe();
  const { isDemo } = useSession();

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <h2 className="border-b border-border px-4 py-3 text-base font-bold">
        Recent activity
      </h2>
      {loading ? (
        <div className="flex justify-center py-4">
          <Spinner className="size-5" />
        </div>
      ) : !bets ? (
        <p role="alert" className="px-4 py-3 text-sm text-muted-foreground">
          Recent activity is unavailable.
        </p>
      ) : bets.length > 0 ? (
        <div className="max-h-80 divide-y divide-border overflow-y-auto">
          {bets.map((bet) => {
            const optionLabel = bet.option_id
              ? options.find((o) => o.id === bet.option_id)?.label
              : null;
            // only the viewer learns which rows are theirs
            const isMine = !isDemo && bet.user_id === user.id;
            return (
              <div
                key={bet.id}
                className={cn(
                  "flex items-center justify-between px-4 py-2.5 text-sm",
                  isMine && "bg-primary/5",
                )}
              >
                <div className="flex items-center gap-2">
                  {optionLabel ? (
                    <Badge variant="outline">{optionLabel}</Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className={
                        bet.side === "YES"
                          ? "bg-success-foreground text-success"
                          : "bg-danger-foreground text-danger"
                      }
                    >
                      {bet.side}
                    </Badge>
                  )}
                  <span className="text-muted-foreground">
                    {new Date(bet.created_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                  {isMine && (
                    <Badge
                      variant="outline"
                      className="border-primary/40 text-primary"
                    >
                      You
                    </Badge>
                  )}
                </div>
                <span className="inline-flex items-center gap-0.5 font-medium">
                  <TartanCoin size={14} />
                  {bet.amount.toLocaleString()}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          No activity yet.
        </p>
      )}
    </section>
  );
}
