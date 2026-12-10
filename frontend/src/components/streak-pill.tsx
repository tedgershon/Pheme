import { Flame } from "lucide-react";
import { IconTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Gold flame used by every streak surface (visit and win streaks). */
export function StreakFlame({ className }: { className?: string }) {
  return (
    <Flame
      aria-hidden="true"
      className={cn("size-3.5 shrink-0 fill-gold text-gold", className)}
    />
  );
}

/**
 * The private visit streak (#117). Light: inline on pages ("6-day streak").
 * Dark: the navbar, number only. Only the signed-in user sees it, and the
 * caller never passes an expired streak.
 */
export function StreakPill({
  days,
  tone = "light",
  pop = false,
  className,
}: {
  days: number;
  tone?: "light" | "dark";
  /** Pop the flame once: the first visit of a new Eastern day. */
  pop?: boolean;
  className?: string;
}) {
  const pillClass = cn(
    "inline-flex shrink-0 items-center gap-1.5 pr-3 pl-2.5 text-[13px] leading-[18px]",
    // The navbar's controls (coin balance, View as User, notifications)
    // share a 32px height and 10px corners; the inline pill stays shorter
    // and fully rounded.
    tone === "dark"
      ? "h-8 rounded-[10px] bg-card font-bold text-black"
      : "h-7 rounded-full border border-streak bg-streak-tint font-semibold text-foreground",
    className,
  );
  const flame = (
    <StreakFlame className={cn(pop && "motion-safe:animate-streak-pop")} />
  );
  if (tone === "dark") {
    const label = `${days}-day visit streak`;
    return (
      <IconTooltip label={label}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users focus the streak to read its tooltip. */}
        <span role="img" aria-label={label} tabIndex={0} className={pillClass}>
          {flame}
          {days}
        </span>
      </IconTooltip>
    );
  }
  return (
    <span className={pillClass}>
      {flame}
      {days === 1 ? "Day 1" : `${days}-day streak`}
    </span>
  );
}
