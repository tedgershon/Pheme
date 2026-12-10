import { unfilteredPath } from "@/lib/filter-paths";

/** The navbar's page links: inline from `lg` up, in the menu below it. */
export const NAV_LINKS = [
  { href: "/markets", label: "Markets" },
  { href: "/resolutions", label: "Resolutions" },
  { href: "/leaderboard", label: "Leaderboard" },
] as const;

/** A filtered view (/leaderboard/month) is still that page. */
export function isActiveNavLink(pathname: string, href: string): boolean {
  return unfilteredPath(pathname) === href;
}
