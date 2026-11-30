import { Flame } from "lucide-react";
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
  const label = `${days}-day visit streak`;
  return (
    <span
      title={tone === "dark" ? label : undefined}
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] leading-[18px]",
        tone === "dark"
          ? "bg-card font-bold text-black"
          : "border border-streak bg-streak-tint font-semibold text-foreground",
        className,
      )}
    >
      <StreakFlame className={cn(pop && "motion-safe:animate-streak-pop")} />
      {tone === "dark" ? (
        <>
          <span aria-hidden="true">{days}</span>
          <span className="sr-only">{label}</span>
        </>
      ) : days === 1 ? (
        "Day 1"
      ) : (
        `${days}-day streak`
      )}
    </span>
  );
}
