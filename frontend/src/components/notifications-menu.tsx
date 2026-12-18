"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { IconTooltip } from "@/components/ui/tooltip";
import { parseApiError } from "@/lib/api";
import { notificationHref } from "@/lib/notification-paths";
import {
  useDeleteNotification,
  useMarkNotificationsRead,
} from "@/lib/query/mutations/notifications";
import {
  notificationsQuery,
  unreadCountQuery,
} from "@/lib/query/queries/notifications";
import { useClickOutside } from "@/lib/use-click-outside";
import { cn } from "@/lib/utils";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationsMenu() {
  const [open, setOpen] = useState(false);
  // The latest failed action. The menu holds it, not the row, so it survives
  // the list refetch that runs before the mutation reports its failure.
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function setMenuOpen(next: boolean) {
    setOpen(next);
    if (!next) setError(null);
  }
  useClickOutside(menuRef, () => setMenuOpen(false));

  const { data: unread, isError: unreadError } = useQuery(unreadCountQuery());
  const unreadCount = unread?.count;
  const hasUnread = unreadCount !== undefined && unreadCount > 0;

  const { data: notifications, isPending } = useQuery({
    ...notificationsQuery({ limit: 20 }),
    enabled: open,
  });

  const markAll = useMarkNotificationsRead();
  const remove = useDeleteNotification();

  // auto-mark on open: clears the unread badge as soon as the user sees the list
  // biome-ignore lint/correctness/useExhaustiveDependencies: only fire on open edge
  useEffect(() => {
    if (open && hasUnread) {
      markAll.mutate(undefined, {
        onError: (err) =>
          setError(
            parseApiError(err, "Could not mark notifications as read.").message,
          ),
      });
    }
  }, [open]);

  return (
    <div ref={menuRef} className="relative">
      {/* No label over the open list: it would cover the first row. */}
      <IconTooltip label="Notifications" disabled={open}>
        <button
          type="button"
          onClick={() => setMenuOpen(!open)}
          aria-label={
            hasUnread ? `Notifications, ${unreadCount} unread` : "Notifications"
          }
          className={cn(
            buttonVariants({ size: "sm" }),
            "relative w-9 rounded-[10px] bg-card px-0 text-black [box-shadow:0_2px_0_black] hover:bg-card/90 active:[box-shadow:0_0_0_black]",
          )}
        >
          <Bell size={16} />
          {hasUnread && (
            <span className="absolute -top-1.5 -right-1.5 flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-destructive-foreground ring-2 ring-white">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </IconTooltip>

      {open && (
        // Below `sm` the list spans the screen under the navbar: anchored to
        // the bell, a 320px list would run off the left edge of a phone. On a
        // short (landscape phone) screen the list shrinks and scrolls instead
        // of running past the bottom.
        <div className="fixed inset-x-2 top-16 z-50 flex max-h-[calc(100dvh-4.5rem)] flex-col rounded-xl border border-border bg-card text-card-foreground shadow-lg sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-80">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
          </div>

          {error && (
            <p
              role="alert"
              className="border-b border-border px-4 py-2 text-xs text-danger"
            >
              {error}
            </p>
          )}

          {!unread && unreadError && (
            <output className="px-4 py-2 text-xs text-muted-foreground">
              Unread count is unavailable.
            </output>
          )}

          <div className="h-72 min-h-0 overflow-y-auto">
            {isPending ? (
              <div className="flex h-full items-center justify-center">
                <Spinner className="size-5 text-muted-foreground" />
              </div>
            ) : !notifications ? (
              <p
                role="alert"
                className="px-4 py-2 text-sm text-muted-foreground"
              >
                Notifications are unavailable.
              </p>
            ) : notifications.length === 0 ? (
              <p className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
                No notifications yet.
              </p>
            ) : (
              <ul>
                {notifications.map((n) => {
                  const href = notificationHref(n);
                  const busy = remove.isPending && remove.variables === n.id;
                  const content = (
                    <>
                      <span
                        className={cn(
                          "mt-1.5 size-2 shrink-0 rounded-full",
                          n.is_read ? "bg-transparent" : "bg-destructive",
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-semibold">
                            {n.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {timeAgo(n.created_at)}
                          </span>
                        </div>
                        <p
                          className={cn(
                            "text-xs text-muted-foreground",
                            n.type === "market_closed"
                              ? "whitespace-pre-line"
                              : "line-clamp-2",
                          )}
                        >
                          {n.body}
                        </p>
                      </div>
                    </>
                  );

                  // Delete sits beside the content, not inside its link, so
                  // each is its own control for the pointer and the keyboard.
                  const contentClass =
                    "flex min-w-0 flex-1 items-start gap-2 py-3 pl-4";

                  return (
                    <li
                      key={n.id}
                      className="flex items-start gap-2 border-b border-border pr-4 transition-colors last:border-b-0 hover:bg-accent/40"
                    >
                      {href ? (
                        <Link
                          href={href}
                          onClick={() => setMenuOpen(false)}
                          className={cn(
                            contentClass,
                            "rounded-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                          )}
                        >
                          {content}
                        </Link>
                      ) : (
                        <div className={contentClass}>{content}</div>
                      )}
                      <IconTooltip label="Delete notification" side="left">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="mt-3 shrink-0 text-muted-foreground hover:text-destructive"
                          aria-label="Delete notification"
                          disabled={busy}
                          onClick={() => {
                            setError(null);
                            remove.mutate(n.id, {
                              onError: (err) =>
                                setError(
                                  parseApiError(
                                    err,
                                    "Could not delete the notification.",
                                  ).message,
                                ),
                            });
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </IconTooltip>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
