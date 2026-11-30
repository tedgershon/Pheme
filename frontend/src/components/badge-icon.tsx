"use client";

import { type ReactNode, useId } from "react";
import { badgeArt, inkFor } from "@/components/badge-art";

const TRACK_EMOJIS: Record<string, string> = {
  steel_baron: "🪙",
  oracle: "🔮",
  architect: "🏗️",
  degen: "🎲",
  whale: "🐋",
};

/** The emoji beside a track heading on the Rewards page. */
export function badgeEmoji(track: string): string {
  return TRACK_EMOJIS[track] ?? "🏆";
}

interface BadgeIconProps {
  track: string;
  tier: number;
  color: string;
  earned: boolean;
  size?: number;
}

/** Where the artwork sits in each tier's frame, on the 40 by 40 badge grid. */
const ART_BOX: Record<number, { cx: number; cy: number; size: number }> = {
  1: { cx: 20, cy: 20, size: 27 },
  2: { cx: 20, cy: 20, size: 24 },
  3: { cx: 20, cy: 20, size: 23 },
  4: { cx: 20, cy: 20, size: 24 },
  5: { cx: 20, cy: 21, size: 22 },
};

/**
 * The tier's frame: a disc, a ringed disc, a starburst, a hexagon and a crowned
 * shield. The art sits on `fill`, so its ink contrasts with that color.
 */
function Frame({
  tier,
  fill,
  color,
  earned,
}: {
  tier: number;
  fill: string;
  color: string;
  earned: boolean;
}) {
  const edge = earned ? "none" : "var(--color-border)";
  if (tier <= 1) {
    return <circle cx="20" cy="20" r="19" fill={fill} stroke={edge} />;
  }
  if (tier === 2) {
    return (
      <>
        <circle
          cx="20"
          cy="20"
          r="18.75"
          fill="none"
          stroke={earned ? color : "var(--color-border)"}
          strokeWidth="2"
          opacity={earned ? 0.45 : 1}
        />
        <circle cx="20" cy="20" r="15.75" fill={fill} stroke={edge} />
      </>
    );
  }
  if (tier === 3) {
    return (
      <>
        <polygon
          points="20,0.5 24.6,8.9 34.1,6.1 31.3,15.4 39.5,20 31.3,24.6 34.1,33.9 24.6,31.1 20,39.5 15.4,31.1 5.9,33.9 8.7,24.6 0.5,20 8.7,15.4 5.9,6.1 15.4,8.9"
          fill={earned ? color : "var(--color-border)"}
          opacity={earned ? 0.4 : 1}
        />
        <circle cx="20" cy="20" r="15" fill={fill} stroke={edge} />
      </>
    );
  }
  if (tier === 4) {
    return (
      <>
        {earned && (
          <circle cx="20" cy="20" r="19.5" fill={color} opacity="0.2" />
        )}
        <path
          d="M20 1.5 L36 10.75 L36 29.25 L20 38.5 L4 29.25 L4 10.75 Z"
          fill={fill}
          stroke={edge}
          strokeLinejoin="round"
        />
      </>
    );
  }
  return (
    <>
      {earned && (
        <>
          <circle cx="20" cy="20" r="19.5" fill={color} opacity="0.15" />
          <polygon
            points="20,0 23,5 27,2 26.5,6.5 31,5.5 29,9 20,4 11,9 9,5.5 13.5,6.5 13,2 17,5"
            fill={color}
          />
        </>
      )}
      <path
        d="M20 4 L34.5 9 V19.5 C34.5 28.5 28.5 34.8 20 38.5 C11.5 34.8 5.5 28.5 5.5 19.5 V9 Z"
        fill={fill}
        stroke={earned ? "white" : "var(--color-border)"}
        strokeOpacity={earned ? 0.35 : 1}
        strokeLinejoin="round"
      />
    </>
  );
}

/** A badge for one tier of a track: the tier's frame around its own artwork. */
export function BadgeIcon({
  track,
  tier,
  color,
  earned,
  size = 28,
}: BadgeIconProps) {
  const clipId = useId();
  const art = badgeArt(track, tier);
  const fill = earned ? color : "var(--color-muted)";
  const box = ART_BOX[tier] ?? ART_BOX[1];
  const left = box.cx - box.size / 2;
  const top = box.cy - box.size / 2;

  let content: ReactNode;
  if (art.kind === "image") {
    const radius = box.size / 2 + 0.5;
    content = (
      <>
        <clipPath id={clipId}>
          <circle cx={box.cx} cy={box.cy} r={radius} />
        </clipPath>
        <image
          href={art.src}
          x={box.cx - radius}
          y={box.cy - radius}
          width={radius * 2}
          height={radius * 2}
          clipPath={`url(#${clipId})`}
          preserveAspectRatio="xMidYMid slice"
          style={earned ? undefined : { filter: "grayscale(1)", opacity: 0.45 }}
        />
      </>
    );
  } else {
    const ink = earned ? inkFor(color) : "var(--color-muted-foreground)";
    content = (
      <g
        transform={`translate(${left} ${top}) scale(${box.size / 24})`}
        opacity={earned ? 1 : 0.8}
      >
        {art.draw({ ink, bg: fill, earned })}
      </g>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      data-badge-art={art.id}
      className="block shrink-0 overflow-visible"
    >
      <Frame tier={tier} fill={fill} color={color} earned={earned} />
      {content}
    </svg>
  );
}
