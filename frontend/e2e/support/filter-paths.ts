// Topic options and path helpers for the filter-path tests (#133).

import { expect, type Page } from "@playwright/test";

export interface TopicOption {
  /** The control's label: "All" or a category name. */
  label: string;
  /** The path segment; null for All, which has none. */
  slug: string | null;
}

/** Every topic selection: the default All, then each shared category. */
export const TOPIC_OPTIONS: readonly TopicOption[] = [
  { label: "All", slug: null },
  { label: "Buggy", slug: "buggy" },
  { label: "Academics", slug: "academics" },
  { label: "Greek Life", slug: "greek-life" },
  { label: "Sports", slug: "sports" },
  { label: "Carnival", slug: "carnival" },
  { label: "Clubs", slug: "clubs" },
  { label: "Events", slug: "events" },
  { label: "Dining", slug: "dining" },
];

export const CATEGORY_OPTIONS = TOPIC_OPTIONS.filter((t) => t.slug);

/** Joins the non-empty segments into a path. */
export function joinPath(...segments: (string | null | undefined)[]) {
  return segments.filter(Boolean).join("/");
}

/** A category other than `topic`, for results that must not show. */
export function otherCategory(topic: TopicOption) {
  const other = CATEGORY_OPTIONS.find((t) => t.label !== topic.label);
  if (!other) throw new Error("No other category");
  return other;
}

export async function expectPath(page: Page, path: string) {
  await expect.poll(() => new URL(page.url()).pathname).toBe(path);
}

/** The header nav link, which stays current on every filtered view. */
export function navLink(page: Page, name: string) {
  return page.getByRole("banner").getByRole("link", { name, exact: true });
}
