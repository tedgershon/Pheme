"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { buttonVariants } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { isActiveNavLink, NAV_LINKS } from "@/lib/nav-links";
import { useClickOutside } from "@/lib/use-click-outside";
import { cn } from "@/lib/utils";

/**
 * The navbar's menu below `lg` (#204): a button that opens a panel under the
 * bar with the page links and, for a signed-in account, `children` (the
 * streak, coin balance and View as User controls). Hidden from `lg` up,
 * where those sit in the bar itself.
 */
export function NavbarMenu({
  pathname,
  children,
}: {
  pathname: string;
  children?: ReactNode;
}) {
  // The path the menu was opened on: any navigation closes it.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const open = openPath === pathname;
  const close = useCallback(() => setOpenPath(null), []);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useClickOutside(menuRef, close);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  return (
    // Not positioned, so the panel spans the whole navbar under the bar.
    <div ref={menuRef} className="lg:hidden">
      <IconTooltip label="Menu" disabled={open}>
        <button
          ref={buttonRef}
          type="button"
          aria-label="Menu"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpenPath(open ? null : pathname)}
          className={cn(
            buttonVariants({ size: "sm" }),
            "relative w-9 rounded-[10px] bg-card px-0 text-black [box-shadow:0_2px_0_black] hover:bg-card/90 active:[box-shadow:0_0_0_black]",
          )}
        >
          {open ? <X size={16} /> : <Menu size={16} />}
        </button>
      </IconTooltip>

      {open && (
        <div
          id={panelId}
          className="absolute inset-x-0 top-full border-b border-white/15 bg-nav-background pb-2 shadow-lg"
        >
          {children && (
            // Following the coin balance to the page already open still
            // closes the menu.
            // biome-ignore lint/a11y/noStaticElementInteractions: Only catches clicks from the links inside.
            // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link fires the same click.
            <div
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a")) close();
              }}
              className="flex flex-wrap items-center gap-3 border-b border-white/15 px-4 py-3"
            >
              {children}
            </div>
          )}
          <nav className="flex flex-col pt-2">
            {NAV_LINKS.map((link) => {
              const active = isActiveNavLink(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  onClick={close}
                  className={cn(
                    "border-l-[3px] px-4 py-3 text-base transition-colors",
                    active
                      ? "border-nav-brand font-bold text-nav-foreground"
                      : "border-transparent font-medium text-nav-muted-foreground hover:text-nav-foreground",
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}
