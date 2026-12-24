import {
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  CalendarArrowDown,
  CalendarArrowUp,
  type LucideIcon,
} from "lucide-react";
import type { MarketSort } from "@/features/markets/market-sort";
import { cn } from "@/lib/utils";

/** A Lucide icon, or the text to draw in its place. */
export type SortIconSource = LucideIcon | string;

/** The symbol for each order, on Markets and on Positions. */
export const MARKET_SORT_ICONS: Record<
  MarketSort,
  { icon: SortIconSource; tone?: string }
> = {
  "pool-high": { icon: ArrowDownWideNarrow },
  "pool-low": { icon: ArrowDownNarrowWide },
  "closing-soon": { icon: CalendarArrowDown },
  "closing-late": { icon: CalendarArrowUp },
  yes: { icon: "Y%", tone: "text-success" },
  no: { icon: "N%", tone: "text-danger" },
};

/** Draws every icon in the same box, so changing one moves nothing. */
export function SortIcon({
  icon: Icon,
  className,
}: {
  icon: SortIconSource;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid size-5 shrink-0 place-items-center", className)}
    >
      {typeof Icon === "string" ? (
        <span className="text-[13px] leading-none font-extrabold tracking-[-0.06em]">
          {Icon}
        </span>
      ) : (
        <Icon strokeWidth={2.25} className="size-[18px]" />
      )}
    </span>
  );
}
