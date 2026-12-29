import type { Market } from "@/lib/types";
import { MarketCard } from "./market-card";
import { isMarketOpen } from "./market-model";
import { type MarketSort, popularThenNewest, sortMarkets } from "./market-sort";

function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="flex items-center gap-2 text-xl leading-7 font-bold tracking-[-0.025em]">
      {title}
      <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs leading-4 font-semibold tracking-normal text-muted-foreground tabular-nums">
        {count}
        <span className="sr-only"> markets</span>
      </span>
    </h2>
  );
}

export function MarketSections({
  markets,
  topic,
  sort,
}: {
  markets: Market[];
  topic: string | null;
  sort: MarketSort | null;
}) {
  function isPendingResolutionStatus(status: Market["status"]) {
    return status === "pending_resolution" || status === "disputed";
  }

  const listed = sortMarkets(markets, sort);
  const open = listed.filter(isMarketOpen);
  const openMarkets = !topic && !sort ? popularThenNewest(open) : open;
  const pendingResolutionMarkets = listed.filter((m) =>
    isPendingResolutionStatus(m.status),
  );
  const closedMarkets = listed.filter(
    (m) => !isMarketOpen(m) && !isPendingResolutionStatus(m.status),
  );

  return (
    <>
      <section className="space-y-3">
        <SectionTitle title="Open Markets" count={openMarkets.length} />
        {openMarkets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No open markets
            {topic ? ` in ${topic}` : ""} right now.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {openMarkets.map((market) => (
              <MarketCard key={market.id} market={market} />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle
          title="Markets Pending Resolution"
          count={pendingResolutionMarkets.length}
        />
        {pendingResolutionMarkets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No markets are currently pending resolution.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pendingResolutionMarkets.map((market) => (
              <MarketCard key={market.id} market={market} />
            ))}
          </div>
        )}
      </section>

      {closedMarkets.length > 0 && (
        <section className="space-y-3">
          <SectionTitle title="Closed Markets" count={closedMarkets.length} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {closedMarkets.map((market) => (
              <MarketCard key={market.id} market={market} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
