import { Scale, Trophy } from "lucide-react";
import { TartanCoin } from "@/components/tartan-coin";

export const SIGN_IN_FEATURES = [
  {
    icon: <TartanCoin size={20} />,
    tile: "bg-warning-foreground",
    heading: "Predict",
    caption: "with virtual Tartan Coins",
  },
  {
    icon: <Scale className="size-5 text-success" />,
    tile: "bg-success/10",
    heading: "Resolve",
    // Fits on one line where the other captions wrap; break it to match.
    caption: (
      <>
        to earn a<br />
        coin reward
      </>
    ),
  },
  {
    icon: <Trophy className="size-5 text-brand-accent" />,
    tile: "bg-brand-tint",
    heading: "Climb",
    caption: "the campus leaderboard",
  },
] as const;

/** The three-column overview beneath the sign-in card. */
export function SignInFeatures() {
  return (
    <ul className="mt-6 grid grid-cols-3 gap-3 sm:gap-4">
      {SIGN_IN_FEATURES.map((item) => (
        <li
          key={item.heading}
          className="flex min-w-0 flex-col items-center text-center"
        >
          <span
            aria-hidden="true"
            className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${item.tile}`}
          >
            {item.icon}
          </span>
          <p className="mt-2 text-sm font-bold">{item.heading}</p>
          <p className="mt-0.5 text-xs text-balance break-words text-muted-foreground sm:text-sm">
            {item.caption}
          </p>
        </li>
      ))}
    </ul>
  );
}
