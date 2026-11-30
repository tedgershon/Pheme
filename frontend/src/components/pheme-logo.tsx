import { cn } from "@/lib/utils";

const TONES = {
  // navy tile, white mark: sign-in and light surfaces
  navy: { tile: "#182c4b", mark: "#ffffff", dot: "#ffffff" },
  // white tile, black mark, Carnegie red dot: on the navbar's red brand block
  light: { tile: "#ffffff", mark: "#000000", dot: "#c41230" },
};

export function PhemeMark({
  size = 28,
  tone = "navy",
  className,
}: {
  size?: number;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  const colors = TONES[tone];
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <rect width="32" height="32" rx="9" fill={colors.tile} />
      <path
        d="M9 23V9h7.2a4.8 4.8 0 0 1 0 9.6H13"
        fill="none"
        stroke={colors.mark}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22.5" cy="23" r="2" fill={colors.dot} />
    </svg>
  );
}
