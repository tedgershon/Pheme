"use client";

import { LogOut, Pencil, Settings, Trophy, User, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { PersonAvatar } from "@/features/profile/person-avatar";
import { primaryName } from "@/features/profile/public-name";
import { isAdminRole } from "@/features/role-preview/role-preview";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import { SIGN_IN_PATH } from "@/lib/sign-in-redirect";
import { useClickOutside } from "@/lib/use-click-outside";
import { cn } from "@/lib/utils";

const MENU_ITEMS = [
  { href: "/profile", label: "Profile", icon: User },
  { href: "/portfolio", label: "Portfolio", icon: Wallet },
  { href: "/rewards", label: "Rewards", icon: Trophy },
];

export function UserMenu() {
  const { isDemo, signOut } = useSession();
  const { user } = useMe();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useClickOutside(menuRef, () => setOpen(false));

  // follows the role preview, so the badge and Admin Panel link hide with it
  const isAdmin = isAdminRole(user.role);

  if (isDemo) {
    return (
      <Link
        href={SIGN_IN_PATH}
        className={cn(
          buttonVariants({ size: "sm" }),
          "bg-card px-4 text-black [box-shadow:0_2px_0_black] hover:bg-card/90 active:[box-shadow:0_0_0_black]",
        )}
      >
        Sign In
      </Link>
    );
  }

  return (
    <div ref={menuRef} className="relative">
      <IconTooltip label="Account menu" disabled={open}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="relative flex items-center"
          aria-label="Account menu"
          aria-expanded={open}
        >
          <PersonAvatar
            name={primaryName(user)}
            avatarUrl={user.avatar_url}
            unoptimized
            className="border-0 bg-card text-black hover:opacity-90"
          />
        </button>
      </IconTooltip>

      {open && (
        <div className="absolute right-0 z-50 mt-2 max-h-[calc(100dvh-4.5rem)] w-64 overflow-y-auto rounded-xl border border-border bg-card text-card-foreground shadow-lg">
          <Link
            href="/profile/edit"
            aria-label="Edit profile"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 rounded-t-xl border-b border-border px-4 py-3 hover:bg-accent focus-visible:bg-accent"
          >
            <span className="group relative">
              <PersonAvatar
                name={primaryName(user)}
                avatarUrl={user.avatar_url}
                size={40}
                unoptimized
              />
              <span className="absolute inset-0 grid place-items-center rounded-full bg-black/60 text-white opacity-0 group-hover:opacity-100">
                <Pencil size={16} aria-hidden="true" />
              </span>
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-semibold">
                  {primaryName(user)}
                </p>
                {isAdmin && (
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    {user.role === "super_admin" ? "Super Admin" : "Admin"}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {user.username}
              </p>
            </div>
          </Link>

          <div className="py-1">
            {MENU_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-accent"
              >
                <item.icon size={16} className="text-muted-foreground" />
                <span>{item.label}</span>
              </Link>
            ))}
            {isAdmin && (
              <Link
                href="/admin"
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-accent"
              >
                <Settings size={16} className="text-muted-foreground" />
                <span>Admin Panel</span>
              </Link>
            )}
          </div>

          <div className="border-t border-border py-1">
            {signOutFailed && (
              <p role="alert" className="px-4 py-2 text-sm text-destructive">
                Could not sign out. Try again.
              </p>
            )}
            <button
              type="button"
              onClick={async () => {
                setSignOutFailed(false);
                try {
                  await signOut();
                  setOpen(false);
                  router.push("/");
                } catch {
                  setSignOutFailed(true);
                }
              }}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-destructive transition-colors hover:bg-accent"
            >
              <LogOut size={16} />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
