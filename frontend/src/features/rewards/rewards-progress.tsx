"use client";

import {
  Check,
  Circle,
  CircleCheck,
  CirclePlus,
  Lock,
  Medal,
  Trophy,
} from "lucide-react";
import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { IconTooltip } from "@/components/ui/tooltip";
import { useBadgeProfileUpdate } from "@/features/profile/mutations";
import type { EquippedBadgesMap, TrackProgress } from "@/lib/types";
import { BadgeIcon, badgeEmoji } from "./badge-icon";
import {
  effectiveTierOf,
  normalizeEquippedBadges,
  summarizeRewards,
} from "./progress";

const TRACK_UNITS: Record<string, string> = {
  steel_baron: "coins",
  oracle: "correct predictions",
  architect: "approved markets",
  degen: "bets",
};

function RewardsSummary({
  tracks,
  equipped,
}: {
  tracks: TrackProgress[];
  equipped: number;
}) {
  const { total, earned, closest } = summarizeRewards(tracks);

  const cells = [
    {
      icon: <Medal className="size-4 text-brand-accent" />,
      tile: "bg-brand-tint",
      label: "Badges earned",
      value: `${earned} of ${total}`,
      detail: `${tracks.length} tracks, five tiers each`,
    },
    {
      icon: <Trophy className="size-4 text-warning" />,
      tile: "bg-warning-foreground",
      label: "Closest next badge",
      value: closest?.next.name ?? "All earned",
      detail: closest
        ? TRACK_UNITS[closest.track.track]
          ? `${closest.remaining.toLocaleString()} ${TRACK_UNITS[closest.track.track]} to go`
          : closest.next.description
        : "Every tier is complete.",
    },
    {
      icon: <Check className="size-4 text-muted-foreground" />,
      tile: "bg-muted",
      label: "Equipped",
      value: `${equipped} of ${tracks.length}`,
      detail: equipped
        ? "Your selection shows on the leaderboard"
        : "Showing your highest earned tier per track",
    },
  ];

  return (
    <div className="grid divide-y divide-border rounded-xl border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {cells.map((cell) => (
        <div key={cell.label} className="flex items-center gap-3 px-4 py-3.5">
          <span
            aria-hidden="true"
            className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${cell.tile}`}
          >
            {cell.icon}
          </span>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{cell.label}</p>
            <p className="wrap-anywhere text-sm font-bold">{cell.value}</p>
            <p className="wrap-anywhere text-xs text-muted-foreground">
              {cell.detail}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function TrackCard({
  track,
  equippedBadgeId,
  showHighestEarned,
  equipDisabled,
  isSaving,
  onEquip,
}: {
  track: TrackProgress;
  equippedBadgeId: string | null;
  showHighestEarned: boolean;
  equipDisabled: boolean;
  isSaving: boolean;
  onEquip: (track: string, badgeId: string | null) => void;
}) {
  const icon = badgeEmoji(track.track);
  const effectiveTier = effectiveTierOf(track);

  const currentTierDef = track.tiers.find(
    (tier) => tier.tier === effectiveTier,
  );
  const nextTierDef = track.tiers.find((tier) => tier.tier > effectiveTier);
  const nextThreshold = nextTierDef?.threshold ?? null;
  const absoluteProgress = Math.max(0, track.current_value);
  const progressPercent =
    nextThreshold !== null
      ? Math.min(100, Math.round((absoluteProgress / nextThreshold) * 100))
      : 100;
  const progressColor =
    nextTierDef?.color ?? currentTierDef?.color ?? "var(--primary)";

  const progressValueLabel =
    nextThreshold !== null
      ? `${Math.min(absoluteProgress, nextThreshold).toLocaleString()} / ${nextThreshold.toLocaleString()}`
      : "Complete";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <span>{icon}</span>
          {track.track_display_name}
        </CardTitle>
        <CardDescription>{track.track_description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {nextTierDef ? (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2 text-sm">
              <span className="min-w-0 wrap-anywhere text-muted-foreground">
                {progressValueLabel} to {nextTierDef.name}
              </span>
              <span className="shrink-0 font-medium">{progressPercent}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-muted">
              <div
                className="h-2.5 rounded-full transition-all"
                style={{
                  width: `${progressPercent}%`,
                  backgroundColor: progressColor,
                }}
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm font-medium text-green-600">
            <Trophy size={16} />
            All tiers completed!
          </div>
        )}

        <ul className="space-y-1.5">
          {track.tiers.map((tier) => {
            const isEarned = tier.tier <= effectiveTier;
            const isNext = tier.tier === nextTierDef?.tier;
            const isEquipped = equippedBadgeId === tier.id;
            const Row = isEarned ? "button" : "div";
            const StatusIcon = isEarned ? Check : isNext ? Circle : Lock;
            const EquipIcon = isEquipped ? CircleCheck : CirclePlus;
            const nameId = `reward-tier-${tier.id}`;
            const detailsId = `${nameId}-details`;
            const equipIconId = `${nameId}-equip-icon`;

            const row = (
              <Row
                type={isEarned ? "button" : undefined}
                aria-labelledby={isEarned ? nameId : undefined}
                aria-describedby={isEarned ? detailsId : undefined}
                aria-pressed={isEarned ? isEquipped : undefined}
                aria-disabled={isEarned && equipDisabled ? true : undefined}
                onClick={
                  isEarned && !equipDisabled
                    ? () => onEquip(track.track, isEquipped ? null : tier.id)
                    : undefined
                }
                className={`flex min-h-14 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                  isEquipped
                    ? "border-green-500 bg-green-500/10"
                    : "border-border"
                } ${
                  isEarned && !equipDisabled
                    ? "cursor-pointer hover:border-green-300 hover:bg-green-50/40"
                    : ""
                }`}
              >
                <StatusIcon
                  aria-hidden="true"
                  size={18}
                  className={`shrink-0 ${
                    isEarned
                      ? isEquipped
                        ? "text-green-600"
                        : "text-green-500"
                      : isNext
                        ? "text-muted-foreground"
                        : "text-muted-foreground/50"
                  }`}
                />
                <BadgeIcon
                  track={track.track}
                  tier={tier.tier}
                  color={tier.color}
                  earned={isEarned}
                  size={32}
                />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span
                    id={nameId}
                    className={`block text-sm font-medium ${!isEarned && !isNext ? "text-muted-foreground" : ""}`}
                  >
                    {tier.name}
                  </span>
                  <span id={detailsId} className="block">
                    <span className="sr-only">
                      {isEarned ? "Earned" : isNext ? "Next tier" : "Locked"}
                    </span>
                    {tier.description && (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {tier.description}
                      </span>
                    )}
                    {(isEquipped ||
                      (showHighestEarned && tier.tier === effectiveTier)) && (
                      <span className="mt-0.5 block text-xs font-medium text-green-700">
                        Showing on leaderboard
                      </span>
                    )}
                  </span>
                </span>
                {isEarned && (
                  <span
                    className={`inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-xs font-medium ${
                      isEquipped
                        ? "bg-green-600 text-white"
                        : "border border-border"
                    }`}
                  >
                    {isSaving ? (
                      "Saving..."
                    ) : (
                      <EquipIcon
                        id={equipIconId}
                        aria-hidden="true"
                        size={16}
                      />
                    )}
                  </span>
                )}
              </Row>
            );

            return (
              <li key={tier.id}>
                {isEarned ? (
                  <IconTooltip
                    label={isEquipped ? "Equipped" : "Equip"}
                    disabled={equipDisabled}
                    anchor={() => document.getElementById(equipIconId)}
                    alignOffset={-6}
                  >
                    {row}
                  </IconTooltip>
                ) : (
                  row
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export function RewardsProgress({
  tracks,
  equipped,
}: {
  tracks: TrackProgress[];
  equipped: EquippedBadgesMap;
}) {
  const {
    update: updateProfile,
    badgeSavePending,
    badgeMapForEdit,
  } = useBadgeProfileUpdate();

  const [savingTrack, setSavingTrack] = useState<string | null>(null);
  const equippedByTrack = normalizeEquippedBadges(equipped);

  const equippedCount = Object.keys(equippedByTrack).length;

  function handleEquip(track: string, badgeId: string | null) {
    // Each save replaces the entire map, so wait for the current edit to settle.
    const next = badgeMapForEdit();
    if (!next) return;
    if (badgeId) {
      next[track] = badgeId;
    } else {
      delete next[track];
    }

    setSavingTrack(track);
    updateProfile.mutate(
      { equipped_badges: next },
      { onSettled: () => setSavingTrack(null) },
    );
  }

  return (
    <>
      <RewardsSummary tracks={tracks} equipped={equippedCount} />
      <div className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-3">
        {tracks.map((track) => (
          <TrackCard
            key={track.track}
            track={track}
            equippedBadgeId={equippedByTrack[track.track] ?? null}
            showHighestEarned={equippedCount === 0}
            equipDisabled={badgeSavePending}
            isSaving={savingTrack === track.track}
            onEquip={handleEquip}
          />
        ))}
      </div>
    </>
  );
}
