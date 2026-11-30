import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BadgeCircle } from "@/components/badge";
import { BADGE_ART, badgeArt, inkFor } from "@/components/badge-art";
import { BadgeIcon } from "@/components/badge-icon";
import type { UserBadge } from "@/lib/types";

const TRACKS = ["steel_baron", "oracle", "architect", "degen", "whale"];
const TIERS = [1, 2, 3, 4, 5];

function equipped(track: string, tier: number, name: string): UserBadge {
  return {
    id: "earned",
    user_id: "user",
    badge_id: "definition",
    track,
    tier,
    earned_at: "2026-11-30",
    badge_definitions: {
      id: "definition",
      track,
      tier,
      name,
      description: "",
      threshold: 1,
      color: "#06b6d4",
    },
  };
}

describe("badge artwork", () => {
  it("gives every tier of every track its own artwork", () => {
    expect(Object.keys(BADGE_ART).sort()).toEqual([...TRACKS].sort());
    const ids = TRACKS.flatMap((track) =>
      TIERS.map((tier) => badgeArt(track, tier).id),
    );
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
    expect(ids).not.toContain("trophy");
  });

  it.each([
    ["architect", 1, "/assets/market-maker-badge.png"],
    ["oracle", 5, "/assets/miami-badge.png"],
  ])("uses the supplied image for %s tier %i", (track, tier, src) => {
    expect(badgeArt(track, tier)).toMatchObject({ kind: "image", src });
    expect(existsSync(new URL(`../../public${src}`, import.meta.url))).toBe(
      true,
    );
    const html = renderToStaticMarkup(
      <BadgeIcon track={track} tier={tier} color="#4f46e5" earned />,
    );
    expect(html).toContain(`href="${src}"`);
  });

  it.each(
    TRACKS.flatMap((track) => TIERS.map((tier) => [track, tier] as const)),
  )("renders %s tier %i earned and locked", (track, tier) => {
    const id = badgeArt(track, tier).id;
    for (const earned of [true, false]) {
      const html = renderToStaticMarkup(
        <BadgeIcon track={track} tier={tier} color="#0f766e" earned={earned} />,
      );
      expect(html).toContain(`data-badge-art="${id}"`);
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it("draws locked badges in muted colors", () => {
    const motif = renderToStaticMarkup(
      <BadgeIcon track="whale" tier={4} color="#db2777" earned={false} />,
    );
    expect(motif).toContain("var(--color-muted)");
    expect(motif).not.toContain("#db2777");
    const image = renderToStaticMarkup(
      <BadgeIcon track="oracle" tier={5} color="#4f46e5" earned={false} />,
    );
    expect(image).toContain("grayscale(1)");
  });

  it("falls back to a trophy for an unknown track or tier", () => {
    expect(badgeArt("streak", 1).id).toBe("trophy");
    expect(badgeArt("oracle", 6).id).toBe("trophy");
  });

  it("picks the ink that contrasts with the tier color", () => {
    expect(inkFor("#5eead4")).toBe("#1f2937");
    expect(inkFor("#fdba74")).toBe("#1f2937");
    expect(inkFor("#0f766e")).toBe("#ffffff");
    expect(inkFor("#be185d")).toBe("#ffffff");
  });
});

describe("an equipped badge on the leaderboard", () => {
  it.each([
    ["architect", 3, "Booth Builder", "carnival-booth"],
    ["whale", 2, "Koi", "koi"],
    ["oracle", 5, "Kenneth C. Griffin", "miami"],
  ])("labels %s tier %i as %s", (track, tier, name, art) => {
    const html = renderToStaticMarkup(
      <BadgeCircle badge={equipped(track, tier, name)} size={20} />,
    );
    expect(html).toContain(`role="img"`);
    expect(html).toContain(`title="${name}"`);
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain(`data-badge-art="${art}"`);
    expect(html).toContain('width="20"');
  });
});
