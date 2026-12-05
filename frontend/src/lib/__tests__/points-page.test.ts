import { describe, expect, it } from "vitest";
import { POINTS_PAGE_SIZE, pointsPage } from "@/lib/points";
import type { PointsEntry } from "@/lib/types";

function board(count: number, rankOf = (index: number) => index + 1) {
  return Array.from(
    { length: count },
    (_, index): PointsEntry => ({
      id: `user-${index + 1}`,
      rank: rankOf(index),
      display_name: `Player ${index + 1}`,
      andrew_id: `player${index + 1}`,
      avatar_url: null,
      points: 1000 - index,
      equipped_badges: {},
    }),
  );
}

const ranks = (entries: PointsEntry[]) => entries.map((entry) => entry.rank);
const span = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe("pointsPage", () => {
  it("counts the podium toward the first 15", () => {
    const page = pointsPage(board(100), 0, null);
    expect(POINTS_PAGE_SIZE).toBe(15);
    expect(ranks(page.podium)).toEqual([1, 2, 3]);
    expect(ranks(page.rows)).toEqual(span(4, 15));
    expect(page).toMatchObject({ page: 0, pageCount: 7, start: 0, end: 15 });
  });

  it("shows 15 list rows and no podium after the first page", () => {
    const second = pointsPage(board(100), 1, null);
    expect(second.podium).toEqual([]);
    expect(ranks(second.rows)).toEqual(span(16, 30));
    expect(second).toMatchObject({ start: 15, end: 30 });

    const last = pointsPage(board(100), 6, null);
    expect(ranks(last.rows)).toEqual(span(91, 100));
    expect(last).toMatchObject({ page: 6, start: 90, end: 100 });
  });

  it("keeps a single page when every entry fits", () => {
    expect(pointsPage(board(15), 0, null)).toMatchObject({
      pageCount: 1,
      end: 15,
    });
    expect(pointsPage(board(2), 0, null)).toMatchObject({
      pageCount: 1,
      rows: [],
      end: 2,
    });
    expect(pointsPage([], 0, null)).toMatchObject({
      pageCount: 1,
      start: 0,
      end: 0,
    });
    expect(pointsPage(board(16), 1, null).rows).toHaveLength(1);
  });

  it("clamps a page past the end to the last page", () => {
    expect(pointsPage(board(20), 5, null)).toMatchObject({
      page: 1,
      start: 15,
      end: 20,
    });
  });

  it("keeps the returned order and shared ranks", () => {
    const tiedBoard = board(30, (index) => (index < 18 ? 14 : index + 1));
    const second = pointsPage(tiedBoard, 1, null);
    expect(second.rows.map((entry) => entry.id)).toEqual(
      tiedBoard.slice(15, 30).map((entry) => entry.id),
    );
    expect(ranks(second.rows).slice(0, 4)).toEqual([14, 14, 14, 19]);
  });

  it("highlights the user on their own page without a pinned row", () => {
    expect(pointsPage(board(100), 1, "user-20").pinned).toBeNull();
    expect(pointsPage(board(100), 0, "user-2").pinned).toBeNull();
    expect(pointsPage(board(100), 0, "user-15").pinned).toBeNull();
  });

  it("pins the user below the rows when they rank on a later page", () => {
    expect(pointsPage(board(100), 0, "user-40").pinned).toMatchObject({
      entry: { id: "user-40", rank: 40 },
      position: "below",
      between: 24,
    });
    expect(pointsPage(board(100), 0, "user-16").pinned).toMatchObject({
      position: "below",
      between: 0,
    });
  });

  it("pins the user above the rows when they rank on an earlier page", () => {
    expect(pointsPage(board(100), 2, "user-2").pinned).toMatchObject({
      entry: { id: "user-2" },
      position: "above",
      between: 28,
    });
    expect(pointsPage(board(100), 1, "user-15").pinned).toMatchObject({
      position: "above",
      between: 0,
    });
  });

  it("pins nothing when the user is not in the results", () => {
    expect(pointsPage(board(100), 3, "someone-else").pinned).toBeNull();
  });
});
