import Link from "next/link";
import { TartanCoin } from "@/components/tartan-coin";
import { Badge } from "@/components/ui/badge";
import { MarketTopicBadges } from "@/features/market-topics/market-topic-badges";
import { resolutionStage } from "@/features/resolution/resolution-stage";
import { marketPath } from "@/lib/market-paths";
import type { Market } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CloseCountdown } from "./close-countdown";
import { getMarketPool } from "./market-model";

/** A status pill for markets that are no longer simply open. */
export function MarketStatusBadge({ market }: { market: Market }) {
  switch (market.status) {
    case "disputed":
      return <Badge variant="destructive">Under Dispute</Badge>;
    case "pending_resolution":
      return (
        <Badge className="border-transparent bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
          {resolutionStage(market)?.kind === "proposal"
            ? market.proposed_outcome === "YES"
              ? "Proposed Yes"
              : "Proposed No"
            : "Community Resolution"}
        </Badge>
      );
    case "admin_review":
      return (
        <Badge variant="outline" className="border-warning text-warning">
          Admin Review
        </Badge>
      );
    case "pending_review":
      return (
        <Badge variant="outline" className="border-warning text-warning">
          Under Review
        </Badge>
      );
    case "denied":
      return <Badge variant="destructive">Denied</Badge>;
    default:
      return null;
  }
}

interface OutcomeLineData {
  key: string;
  label: string;
  pct: number | null;
  pool: number;
  tone: "yes" | "no";
}

/** Yes/No (or the two leading options) with chance, bar and coins staked. */
function getLines(market: Market): OutcomeLineData[] {
  const pool = getMarketPool(market);
  if (market.market_type === "multichoice") {
    return [...(market.options ?? [])]
      .sort((a, b) => b.pool_total - a.pool_total)
      .slice(0, 2)
      .map((option, i) => ({
        key: option.id,
        label: option.label,
        pct: pool > 0 ? Math.round((option.pool_total / pool) * 100) : null,
        pool: option.pool_total,
        tone: i === 0 ? "yes" : "no",
      }));
  }
  const yes =
    pool > 0 ? Math.round((market.yes_pool_total / pool) * 100) : null;
  return [
    {
      key: "yes",
      label: "Yes",
      pct: yes,
      pool: market.yes_pool_total,
      tone: "yes",
    },
    {
      key: "no",
      label: "No",
      pct: yes === null ? null : 100 - yes,
      pool: market.no_pool_total,
      tone: "no",
    },
  ];
}

function OutcomeLine({ line }: { line: OutcomeLineData }) {
  const text = line.tone === "yes" ? "text-success" : "text-danger";
  return (
    <div className="flex min-h-6 items-center gap-2.5 text-sm">
      <span className={cn("flex shrink-0 items-center gap-1.5", text)}>
        <span className="w-[26px] truncate font-medium">{line.label}</span>
        <span className="w-[38px] text-right leading-5 font-bold tabular-nums">
          {line.pct === null ? "–" : `${line.pct}%`}
        </span>
      </span>
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full transition-[width] duration-500 ease-out",
            line.tone === "yes" ? "bg-success" : "bg-danger",
          )}
          style={{ width: `${line.pct ?? 0}%` }}
        />
      </span>
      <span
        className={cn(
          "inline-flex w-20 shrink-0 items-center justify-end gap-0.5 font-medium tabular-nums",
          text,
        )}
      >
        <TartanCoin size={14} />
        {line.pool.toLocaleString("en-US")}
      </span>
    </div>
  );
}

/**
 * Market card for the Home and Markets grids: topics, question, a Yes and No
 * row each with its own chance, then pool and close time. Soft lift; hover
 * raises it 2px.
 */
export function MarketCard({ market }: { market: Market }) {
  const pool = getMarketPool(market);
  const open = market.status === "open";

  return (
    <Link
      href={marketPath(market)}
      className="group flex h-full min-w-0 flex-col gap-4 rounded-xl border border-black/[0.06] bg-card p-[18px] text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_12px_-2px_rgba(0,0,0,0.06)] transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[0_2px_4px_rgba(0,0,0,0.05),0_10px_20px_-4px_rgba(0,0,0,0.1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:border-white/10"
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <MarketStatusBadge market={market} />
          <MarketTopicBadges categories={market.categories} max={2} />
        </div>
        <h3 className="line-clamp-3 text-base leading-[1.375] font-semibold break-words">
          {market.title}
        </h3>
      </div>

      <div className="mt-auto space-y-3">
        {getLines(market).map((line) => (
          <OutcomeLine key={line.key} line={line} />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-3.5 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-0.5 tabular-nums">
          <TartanCoin size={14} />
          {pool > 0
            ? `${pool.toLocaleString("en-US")} pool`
            : "No predictions yet"}
        </span>
        <CloseCountdown closeAt={market.close_at} emphasizeSoon={open} />
      </div>
    </Link>
  );
}
