"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trophy, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { BadgeIcon } from "@/components/badge-icon";
import { buttonVariants } from "@/components/ui/button";
import { useBadgeProfileUpdate } from "@/features/profile/mutations";
import { useMe } from "@/lib/query/queries/auth";
import { rewardsQuery } from "@/lib/query/queries/rewards";
import type { TrackProgress } from "@/lib/types";

function BadgeSlot({ track }: { track: TrackProgress }) {
  const { user } = useMe();
  const { update, badgeSavePending, badgeMapForEdit } = useBadgeProfileUpdate();
  const [open, setOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const equipment = user.equipped_badges;
  const equipped = track.tiers.find(
    (tier) => tier.id === equipment?.[track.track],
  );
  const choices = track.tiers.filter(
    (tier) => tier.tier <= track.current_tier && tier.id !== equipped?.id,
  );
  const name = track.track_display_name;

  function save(badgeId: string | null) {
    const next = badgeMapForEdit();
    if (!next) return;
    if (badgeId) next[track.track] = badgeId;
    else delete next[track.track];
    const isSwap = Boolean(equipped && badgeId);
    // The selected option leaves the list on a swap, so move focus first.
    if (isSwap) titleRef.current?.focus();
    update.mutate(
      { equipped_badges: next },
      {
        onSuccess: () => {
          if (!isSwap) setOpen(false);
        },
      },
    );
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (update.isPending) return;
        update.reset();
        setOpen(next);
      }}
    >
      <Dialog.Trigger
        aria-label={`${name}, ${equipped?.name ?? "empty"}, choose badge`}
        className="group flex w-20 flex-col items-center gap-2 rounded-lg text-center text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="grid size-14 place-items-center rounded-xl border border-dashed border-border bg-background text-muted-foreground group-hover:border-primary group-hover:text-primary">
          {equipped ? (
            <BadgeIcon
              track={track.track}
              tier={equipped.tier}
              color={equipped.color}
              earned
              size={44}
            />
          ) : (
            <Plus size={20} />
          )}
        </span>
        <span>{name}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-black/45" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-[61] max-h-[85dvh] w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title
              ref={titleRef}
              tabIndex={-1}
              className="text-lg font-semibold"
            >
              Choose {/^[aeiou]/i.test(name) ? "an" : "a"} {name} badge
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close badge picker"
              disabled={update.isPending}
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
            >
              <X />
            </Dialog.Close>
          </div>
          {choices.length ? (
            <div className="space-y-2">
              {choices.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  disabled={badgeSavePending}
                  onClick={() => save(tier.id)}
                  className="flex w-full items-center gap-3 rounded-lg border border-border p-2 text-left text-sm font-medium hover:bg-accent disabled:opacity-60"
                >
                  <BadgeIcon
                    track={track.track}
                    tier={tier.tier}
                    color={tier.color}
                    earned
                    size={32}
                  />
                  {tier.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No other unlocked badges for this track.
            </p>
          )}
          {update.isPending && (
            <output className="block text-sm">Saving...</output>
          )}
          {equipped && (
            <button
              type="button"
              disabled={badgeSavePending}
              onClick={() => save(null)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Unequip
            </button>
          )}
          {update.isError && (
            <div
              role="alert"
              className="flex items-center gap-3 text-sm text-destructive"
            >
              Could not save your badge.
              <button
                type="button"
                disabled={badgeSavePending}
                className="font-semibold underline"
                onClick={() =>
                  save(update.variables?.equipped_badges?.[track.track] ?? null)
                }
              >
                Retry
              </button>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ProfileBadges() {
  const rewards = useQuery(rewardsQuery());
  return (
    <section
      aria-labelledby="badges-heading"
      className="space-y-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="badges-heading" className="text-sm font-semibold">
          Equipped badges
        </h2>
        <Link
          href="/rewards"
          className={buttonVariants({ variant: "outline", size: "xs" })}
        >
          <Trophy aria-hidden="true" />
          View Rewards
        </Link>
      </div>
      {rewards.data ? (
        <div className="flex flex-wrap justify-center gap-3">
          {rewards.data.tracks.map((track) => (
            <BadgeSlot key={track.track} track={track} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {rewards.isPending ? "Loading badges…" : "Badges are unavailable."}
        </p>
      )}
    </section>
  );
}
