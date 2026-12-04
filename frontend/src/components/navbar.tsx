"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NotificationsMenu } from "@/components/notifications-menu";
import { PhemeMark } from "@/components/pheme-logo";
import { RolePreviewToggle } from "@/components/role-preview-toggle";
import { StreakPill } from "@/components/streak-pill";
import { TartanCoin } from "@/components/tartan-coin";
import { IconTooltip } from "@/components/ui/tooltip";
import { UserMenu } from "@/components/user-menu";
import { unfilteredPath } from "@/lib/filter-paths";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import { useFirstVisitToday } from "@/lib/use-first-visit-today";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "/markets", label: "Markets" },
  { href: "/resolutions", label: "Resolutions" },
  { href: "/leaderboard", label: "Leaderboard" },
];

/**
 * CMU black bar with a Carnegie red brand block flush left. The right cluster
 * lines up with the page content's right edge (max-w-7xl, px-4).
 */
export function Navbar() {
  const pathname = usePathname();
  const { isDemo } = useSession();
  const { user } = useMe();
  const streak = !isDemo ? user.current_streak : null;
  const popStreak = useFirstVisitToday("streak-pop", streak != null);

  return (
    <header className="sticky top-0 z-50 flex h-14 items-stretch border-b border-border bg-nav-background">
      <Link
        href="/"
        aria-label="Pheme at Carnegie Mellon University, home"
        className="flex shrink-0 items-center gap-2.5 bg-nav-brand px-4 text-lg leading-[25px] font-bold text-nav-foreground sm:px-7"
      >
        <PhemeMark size={35} tone="light" />
        <span aria-hidden="true">@</span>
        <Image
          src="/assets/cmu-wordmark.png"
          alt=""
          width={54}
          height={35}
          priority
          className="h-[35px] w-auto brightness-0 invert"
        />
      </Link>

      <div className="flex min-w-0 flex-1 items-stretch pr-[max(1rem,calc((100vw-80rem)/2+1rem))] pl-3 sm:pl-7">
        <nav className="hidden items-stretch gap-2 sm:flex">
          {NAV_LINKS.map((link) => {
            // A filtered view (/leaderboard/month) is still that page.
            const active = unfilteredPath(pathname) === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex items-center px-3 text-sm transition-colors",
                  active
                    ? "font-bold text-nav-foreground"
                    : "font-medium text-nav-muted-foreground hover:text-nav-foreground",
                )}
              >
                {link.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[3px] bg-nav-brand"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          {!isDemo && (
            <>
              {streak != null && streak > 0 && (
                <StreakPill days={streak} tone="dark" pop={popStreak} />
              )}
              <IconTooltip label="Coin balance">
                <Link
                  href="/portfolio"
                  aria-label={`Coin balance: ${user.tartan_coin_balance.toLocaleString()} Tartan Coins`}
                  className="flex h-8 items-center gap-1.5 rounded-[10px] bg-card px-2.5 text-sm font-bold text-black tabular-nums [box-shadow:0_2px_0_black] transition-[transform,box-shadow] duration-100 active:translate-y-0.5 active:[box-shadow:0_0_0_black]"
                >
                  <TartanCoin size={16} />
                  <span>{user.tartan_coin_balance.toLocaleString()}</span>
                </Link>
              </IconTooltip>
              <RolePreviewToggle />
              <NotificationsMenu />
            </>
          )}
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
