import type { ReactNode } from "react";

/**
 * Colors a motif is drawn with. `ink` contrasts with the frame behind the
 * motif and `bg` repeats that frame color, so a shape drawn in `bg` reads as a
 * cut-out. Locked badges draw every part in `ink` or `bg`.
 */
export interface MotifPalette {
  ink: string;
  bg: string;
  earned: boolean;
}

type Motif = (p: MotifPalette) => ReactNode;

/** A tier's artwork: a motif drawn on a 24 by 24 grid, or a supplied image. */
export type BadgeArt =
  | { kind: "motif"; id: string; draw: Motif }
  | { kind: "image"; id: string; src: string };

const DARK_INK = "#1f2937";
const ORCA_BLACK = "#111827";
const WHITE = "#ffffff";

/** An earned badge's accent color for a part, or the locked badge's ink or cut-out. */
function paint(p: MotifPalette, color: string, locked: "ink" | "bg" = "ink") {
  if (p.earned) return color;
  return locked === "ink" ? p.ink : p.bg;
}

/** Four-point sparkle centered on (x, y). */
function sparkle(x: number, y: number, r: number) {
  const k = r * 0.28;
  return `M${x} ${y - r}L${x + k} ${y - k}L${x + r} ${y}L${x + k} ${y + k}L${x} ${y + r}L${x - k} ${y + k}L${x - r} ${y}L${x - k} ${y - k}Z`;
}

// Steel Baron: from the mill floor to the man who owned it.

const hammer: Motif = (p) => (
  <g transform="rotate(-40 12 12)" fill={p.ink}>
    <rect x="10.4" y="7" width="3.2" height="16" rx="1.4" />
    <path d="M4 3.5h9.5l4.5 2v3l-4.5 2H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z" />
  </g>
);

const girder: Motif = (p) => (
  <path fill={p.ink} d="M3 3.5h18v4.5h-6.5v8H21v4.5H3V16h6.5V8H3Z" />
);

const hardHat: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M4 16.5C4 10.5 7.5 6 12 6s8 4.5 8 10.5Z" />
    <rect x="1.5" y="16" width="21" height="3.5" rx="1.75" />
    <path
      d="M10.4 6.6V16M13.6 6.6V16"
      stroke={p.bg}
      strokeWidth="1.1"
      fill="none"
    />
  </g>
);

const mill: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M2 22V11.5l5 3v-3l5 3v-3l4 2.4V5h4v17Z" />
    <circle cx="18.6" cy="2.6" r="1.7" />
    <circle cx="21.6" cy="1.6" r="1.2" />
    <rect x="4.5" y="17" width="2.5" height="2.5" fill={p.bg} />
    <rect x="9.5" y="17" width="2.5" height="2.5" fill={p.bg} />
  </g>
);

const topHat: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M6.5 3.5h11l-1 13h-9Z" />
    <rect x="1.5" y="16" width="21" height="3.5" rx="1.75" />
    <rect
      x="7.1"
      y="12.5"
      width="9.8"
      height="2.4"
      fill={paint(p, "#b91c1c", "bg")}
    />
  </g>
);

// Oracle: from a lucky guess to seeing the market before it moves.

const LEAF =
  "M0 0C-3.6-2.6-5.4-4.8-5.4-7a2.7 2.7 0 0 1 5.4-1a2.7 2.7 0 0 1 5.4 1C5.4-4.8 3.6-2.6 0 0Z";

const clover: Motif = (p) => (
  <g fill={p.ink}>
    <path
      d="M12 11.5C12.6 15.5 14.2 19 17 22"
      fill="none"
      stroke={p.ink}
      strokeWidth="2"
      strokeLinecap="round"
    />
    {[45, 135, 225, 315].map((angle) => (
      <path
        key={angle}
        d={LEAF}
        transform={`translate(12 11) rotate(${angle}) scale(1.05)`}
        stroke={p.bg}
        strokeWidth="0.9"
      />
    ))}
  </g>
);

const eye: Motif = (p) => (
  <g>
    <path
      fill={p.ink}
      d="M1 12C4.5 5.5 19.5 5.5 23 12 19.5 18.5 4.5 18.5 1 12Z"
    />
    <circle cx="12" cy="12" r="4.6" fill={p.bg} />
    <circle cx="12" cy="12" r="2.4" fill={p.ink} />
  </g>
);

const crystalBall: Motif = (p) => (
  <g fill={p.ink}>
    <circle cx="12" cy="10" r="8" />
    <path d="M6 18.5h12l2 4H4Z" />
    <path d={sparkle(9.2, 7.4, 3)} fill={p.bg} />
    <path d={sparkle(14.6, 12.4, 1.8)} fill={p.bg} />
  </g>
);

const moonAndStars: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M10.38 3.02A9 9 0 1 0 19.55 14.81 7.5 7.5 0 0 1 10.38 3.02Z" />
    <path d={sparkle(17.8, 5.4, 3.6)} />
    <path d={sparkle(21.4, 10.4, 1.9)} />
  </g>
);

// Architect: the campus traditions behind a good market.

const FENCE_PAINT = ["#ef4444", "#facc15", WHITE, "#3b82f6"];

const paintedFence: Motif = (p) => (
  <g>
    <rect x="0.5" y="9" width="23" height="2.6" rx="0.6" fill={p.ink} />
    <rect x="0.5" y="16" width="23" height="2.6" rx="0.6" fill={p.ink} />
    {FENCE_PAINT.map((color, i) => {
      const x = 2 + i * 5.25;
      return (
        <path
          key={color}
          d={`M${x} 6.5L${x + 2} 3.5L${x + 4} 6.5V22H${x}Z`}
          fill={paint(p, color)}
          stroke={p.ink}
          strokeWidth={p.earned ? 0.9 : 0}
          strokeLinejoin="round"
        />
      );
    })}
  </g>
);

/** A Carnival booth: a striped peaked awning over a counter. */
const carnivalBooth: Motif = (p) => {
  const red = paint(p, "#ef4444");
  const white = paint(p, WHITE, "bg");
  const base = [1.5, 6.75, 12, 17.25, 22.5];
  return (
    <g stroke={p.ink} strokeWidth="0.7" strokeLinejoin="round">
      <path d="M12 4.5V0.6" strokeWidth="1.2" />
      <path
        d="M12.4 0.6L16.6 1.9 12.4 3.2Z"
        fill={paint(p, "#facc15")}
        stroke="none"
      />
      {base.slice(0, 4).map((x, i) => (
        <path
          key={x}
          d={`M12 3.8L${x} 11H${base[i + 1]}Z`}
          fill={i % 2 === 0 ? red : white}
        />
      ))}
      {[0, 1, 2, 3, 4].map((i) => {
        const x = 1.5 + i * 4.2;
        return (
          <path
            key={x}
            d={`M${x} 11h4.2a2.1 2.1 0 0 1-4.2 0Z`}
            fill={i % 2 === 0 ? white : red}
          />
        );
      })}
      <rect x="3" y="13" width="2" height="5" fill={p.ink} stroke="none" />
      <rect x="19" y="13" width="2" height="5" fill={p.ink} stroke="none" />
      <rect
        x="1.5"
        y="17"
        width="21"
        height="5.5"
        rx="0.8"
        fill={p.ink}
        stroke="none"
      />
    </g>
  );
};

const trendUp: Motif = (p) => (
  <g
    fill="none"
    stroke={p.ink}
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 18.5l6.5-6.5 4.5 4.5L21 8.5" />
    <path d="M14.5 7.5H21.5V14.5" />
  </g>
);

const mortarboard: Motif = (p) => (
  <g>
    <path d="M6 12v4.4c0 1.8 2.7 3.1 6 3.1s6-1.3 6-3.1V12Z" fill={p.ink} />
    <path d="M12 3.5L23 9 12 14.5 1 9Z" fill={p.ink} />
    <path
      d="M12 9L20.5 10.6V17"
      fill="none"
      stroke={paint(p, "#facc15")}
      strokeWidth="1.3"
      strokeLinecap="round"
    />
    <rect
      x="19.3"
      y="16.4"
      width="2.4"
      height="4.2"
      rx="0.8"
      fill={paint(p, "#facc15")}
    />
  </g>
);

// Degen: from a single roll to riding a rocket.

const die: Motif = (p) => (
  <g>
    <rect x="3" y="3" width="18" height="18" rx="4" fill={p.ink} />
    {[
      [8, 8],
      [12, 12],
      [16, 16],
    ].map(([x, y]) => (
      <circle key={x} cx={x} cy={y} r="2.1" fill={p.bg} />
    ))}
  </g>
);

const HEART =
  "M0 2.4C-2.4 0.6-3.4-0.6-3.4-1.8a1.7 1.7 0 0 1 3.4-0.6a1.7 1.7 0 0 1 3.4 0.6C3.4-0.6 2.4 0.6 0 2.4Z";

const cards: Motif = (p) => (
  <g stroke={p.bg} strokeWidth="1.2">
    <rect
      x="3"
      y="3.5"
      width="11"
      height="16"
      rx="1.8"
      fill={p.ink}
      transform="rotate(-14 8.5 11.5)"
    />
    <g transform="rotate(12 15 12.5)">
      <rect x="9.5" y="4" width="11" height="16" rx="1.8" fill={p.ink} />
      <path
        d={HEART}
        transform="translate(15 11.5) scale(1.25)"
        fill={paint(p, "#ef4444", "bg")}
        stroke="none"
      />
    </g>
  </g>
);

const pokerChip: Motif = (p) => (
  <g>
    <circle cx="12" cy="12" r="10.5" fill={p.ink} />
    {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
      <rect
        key={angle}
        x="10.6"
        y="1.5"
        width="2.8"
        height="3.6"
        fill={p.bg}
        transform={`rotate(${angle} 12 12)`}
      />
    ))}
    <circle
      cx="12"
      cy="12"
      r="5.6"
      fill="none"
      stroke={p.bg}
      strokeWidth="1.5"
    />
  </g>
);

const slotMachine: Motif = (p) => (
  <g>
    <rect x="5" y="1.5" width="11" height="3.5" rx="1" fill={p.ink} />
    <rect x="2.5" y="4.5" width="16" height="15" rx="2" fill={p.ink} />
    <rect x="4.5" y="8" width="12" height="7" rx="1" fill={p.bg} />
    {[5.5, 9.4, 13.3].map((x) => (
      <rect
        key={x}
        x={x}
        y="9.2"
        width="2.4"
        height="4.6"
        rx="0.6"
        fill={paint(p, "#ef4444")}
      />
    ))}
    <rect x="1.5" y="19" width="18" height="3.5" rx="1" fill={p.ink} />
    <path
      d="M18.5 13H21.5V6"
      fill="none"
      stroke={p.ink}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <circle cx="21.5" cy="4.6" r="2" fill={paint(p, "#ef4444")} />
  </g>
);

const rocket: Motif = (p) => (
  <g transform="rotate(45 12 12)">
    <path d="M9.6 17.4Q12 24.5 14.4 17.4Z" fill={paint(p, "#f97316")} />
    <path d="M8.3 12.5L4.5 16.5V20L8.5 17.2Z" fill={p.ink} />
    <path d="M15.7 12.5L19.5 16.5V20L15.5 17.2Z" fill={p.ink} />
    <path
      d="M12 0.5C15.6 3.6 16.6 8.4 16 17.5H8C7.4 8.4 8.4 3.6 12 0.5Z"
      fill={p.ink}
    />
    <circle cx="12" cy="8.5" r="2.2" fill={p.bg} />
  </g>
);

// Whale: bigger fish for bigger single bets.

const smallFish: Motif = (p) => (
  <g transform="translate(3 4.5) scale(0.75)">
    <path
      fill={p.ink}
      d="M2 12C5.5 6 14 4.5 19 9.5L23 12 19 14.5C14 19.5 5.5 18 2 12Z"
      transform="matrix(-1 0 0 1 24 0)"
    />
    <path fill={p.ink} d="M19.5 12L24 6.5V17.5Z" />
    <path fill={p.ink} d="M9 7.6L12.5 3.8 14 8Z" />
    <circle cx="6.6" cy="11" r="1.4" fill={p.bg} />
  </g>
);

/** A koi seen from above, its body curving as it swims. */
const koi: Motif = (p) => {
  const body = paint(p, WHITE);
  const spots = paint(p, "#f97316", "bg");
  const outline = p.earned ? DARK_INK : "none";
  return (
    <g stroke={outline} strokeWidth="0.8" strokeLinejoin="round">
      <ellipse
        cx="21"
        cy="10.6"
        rx="2.9"
        ry="1.5"
        fill={body}
        transform="rotate(40 21 10.6)"
      />
      <ellipse
        cx="10.6"
        cy="8.4"
        rx="2.9"
        ry="1.5"
        fill={body}
        transform="rotate(-30 10.6 8.4)"
      />
      <path
        fill={body}
        d="M17.2 1.4C20.6 2.6 20.6 7.4 18.6 10.6 16.8 13.6 13.6 15.8 10.8 17.6 10.6 19.8 9.8 21.8 8.6 23.2 8 21.6 7.4 20.8 6.8 20 5.6 19.6 4.6 19 2.2 18.4 5 17.4 6.4 16.6 7.8 15.6 10.2 13.6 11.6 10.8 12.2 8 12.8 5 14 1.8 17.2 1.4Z"
      />
      <g stroke="none" fill={spots}>
        <ellipse cx="16.6" cy="4.4" rx="1.9" ry="1.7" />
        <ellipse
          cx="15"
          cy="10.6"
          rx="1.5"
          ry="2.3"
          transform="rotate(30 15 10.6)"
        />
        <circle cx="10.9" cy="15.4" r="1.1" />
      </g>
    </g>
  );
};

const dolphin: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M23 15.2C21.6 14.8 20.4 14.3 19.6 13.6 18.6 10 15.6 7.4 12.2 7.1L9.6 3.4 9.2 7.4C6.2 8.4 4 11 3.2 14.4L0.8 13 1.6 17.6 6 19.8 4.8 17C6.8 13.6 10.4 12.2 14 12.6L15.6 15.8 17.4 14C19 15.2 21 15.8 23 15.2Z" />
    <circle cx="17.6" cy="11" r="0.9" fill={p.bg} />
  </g>
);

const orca: Motif = (p) => {
  const body = paint(p, ORCA_BLACK);
  const patch = paint(p, WHITE, "bg");
  return (
    <g>
      <path
        fill={body}
        d="M23 13.5C23 10 19.5 8.4 15 8.3L11.2 1.8 9.8 8.7C6.8 9.3 4.6 10.8 3.6 12.6L0.8 10.4 1.8 14 0.8 17.6 3.8 15.2C6 17.6 10 18.6 14.5 18.6 19.5 18.6 23 17 23 13.5Z"
      />
      <path
        fill={patch}
        d="M8.6 16.7C11.6 17.7 16.6 17.8 20.4 16.2 18.8 15 15.6 14.8 12.6 15.2 10.8 15.5 9.6 16.1 8.6 16.7Z"
      />
      <ellipse
        cx="18.6"
        cy="11.2"
        rx="2.2"
        ry="1"
        fill={patch}
        transform="rotate(-12 18.6 11.2)"
      />
      <path fill={body} d="M15 17.2L13.4 21.4 17.2 17.8Z" />
      {p.earned && (
        <path
          fill="none"
          stroke={WHITE}
          strokeOpacity="0.55"
          strokeWidth="0.6"
          d="M23 13.5C23 10 19.5 8.4 15 8.3L11.2 1.8 9.8 8.7C6.8 9.3 4.6 10.8 3.6 12.6L0.8 10.4 1.8 14 0.8 17.6 3.8 15.2C6 17.6 10 18.6 14.5 18.6 19.5 18.6 23 17 23 13.5Z"
        />
      )}
    </g>
  );
};

const spoutingWhale: Motif = (p) => (
  <g>
    <path
      fill={p.ink}
      d="M23.5 14.5C23.5 10.2 20.5 8.2 15.5 8.2 10.8 8.2 7.8 10.6 6.2 13.4 5.7 11.8 5 10.4 4 9.2L0.6 8.4 2.6 10.6 1 13.2 4.4 11.8C5 13.4 5.3 15 5.5 16.4 6.8 19.2 10.4 20.8 15 20.8 20.2 20.8 23.5 18.6 23.5 14.5Z"
    />
    <path
      fill="none"
      stroke={p.ink}
      strokeWidth="1.5"
      strokeLinecap="round"
      d="M16 7.4V3.4M16 6C15.6 4.4 14.6 3.4 13 2.8M16 6C16.4 4.4 17.4 3.4 19 2.8"
    />
    <circle cx="19.8" cy="12.6" r="1.1" fill={p.bg} />
    <path
      d="M23.2 15.8C21 16.6 18.4 16.8 16.4 16.2"
      fill="none"
      stroke={p.bg}
      strokeWidth="1"
      strokeLinecap="round"
    />
  </g>
);

const trophy: Motif = (p) => (
  <g fill={p.ink}>
    <path d="M6 3h12v6a6 6 0 0 1-12 0Z" />
    <path
      d="M6 5H3v2a4 4 0 0 0 4 4M18 5h3v2a4 4 0 0 1-4 4"
      fill="none"
      stroke={p.ink}
      strokeWidth="1.8"
    />
    <rect x="10.5" y="14" width="3" height="4" />
    <rect x="7" y="18" width="10" height="3.5" rx="1" />
  </g>
);

function motif(id: string, draw: Motif): BadgeArt {
  return { kind: "motif", id, draw };
}

function image(id: string, src: string): BadgeArt {
  return { kind: "image", id, src };
}

/** Artwork by track key, tier 1 first. Badge IDs and names live in the database. */
export const BADGE_ART: Record<string, readonly BadgeArt[]> = {
  steel_baron: [
    motif("hammer", hammer),
    motif("girder", girder),
    motif("hard-hat", hardHat),
    motif("mill", mill),
    motif("top-hat", topHat),
  ],
  oracle: [
    motif("clover", clover),
    motif("eye", eye),
    motif("crystal-ball", crystalBall),
    motif("moon-and-stars", moonAndStars),
    image("miami", "/assets/miami-badge.png"),
  ],
  architect: [
    image("market-maker", "/assets/market-maker-badge.png"),
    motif("painted-fence", paintedFence),
    motif("carnival-booth", carnivalBooth),
    motif("trend-up", trendUp),
    motif("mortarboard", mortarboard),
  ],
  degen: [
    motif("die", die),
    motif("cards", cards),
    motif("poker-chip", pokerChip),
    motif("slot-machine", slotMachine),
    motif("rocket", rocket),
  ],
  whale: [
    motif("small-fish", smallFish),
    motif("koi", koi),
    motif("dolphin", dolphin),
    motif("orca", orca),
    motif("spouting-whale", spoutingWhale),
  ],
};

const FALLBACK_ART = motif("trophy", trophy);

/** The artwork for a track and tier, or a trophy for an unknown pair. */
export function badgeArt(track: string, tier: number): BadgeArt {
  return BADGE_ART[track]?.[tier - 1] ?? FALLBACK_ART;
}

/** Dark or white ink, whichever contrasts more with a #rrggbb frame color. */
export function inkFor(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return WHITE;
  const channel = (offset: number) => {
    const value = Number.parseInt(match[1].slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  // Equal contrast against #1f2937 and white falls near 0.22.
  return luminance > 0.22 ? DARK_INK : WHITE;
}
