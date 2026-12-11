"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SectionView } from "@/lib/section-pages";

/**
 * Whether a Portfolio section is expanded, and its page. A new `resetKey`,
 * such as the section's filters, sends it back to its first page; each section
 * keeps its own, so paging one leaves the other where it was.
 */
export function useSectionView(resetKey: string) {
  const [view, setView] = useState({ expanded: false, page: 0, resetKey });
  // Reset on the change itself, so clearing filters back to an earlier key
  // does not bring back the page last seen under it.
  if (view.resetKey !== resetKey) {
    setView({ expanded: view.expanded, page: 0, resetKey });
  }
  const current: SectionView = {
    expanded: view.expanded,
    page: view.resetKey === resetKey ? view.page : 0,
  };
  return {
    view: current,
    goTo: (page: number) => setView({ expanded: true, page, resetKey }),
    // Expanding again starts on the first page.
    toggle: () => setView({ expanded: !current.expanded, page: 0, resetKey }),
  };
}

/** Brings the section's top back into view when the reader is below it. */
function keepPlace(section: RefObject<HTMLElement | null>) {
  requestAnimationFrame(() => {
    const top = section.current?.getBoundingClientRect().top;
    if (top !== undefined && top < 0) {
      section.current?.scrollIntoView({ block: "start" });
    }
  });
}

/**
 * Show more / Show less, and Previous and Next once expanded. A disabled
 * button stays focusable, so the one just pressed keeps focus at either end.
 */
export function SectionPager({
  noun,
  listId,
  section,
  view,
  canExpand,
  pageCount,
  hasNext,
  busy = false,
  onToggle,
  onPage,
}: {
  /** "positions": names the controls, as two sections share the page. */
  noun: string;
  listId: string;
  section: RefObject<HTMLElement | null>;
  view: SectionView;
  /** More entries than the preview holds. */
  canExpand: boolean;
  /** Unknown when the server only says whether another page follows. */
  pageCount?: number;
  hasNext: boolean;
  /** A page is loading: hold both directions until it settles. */
  busy?: boolean;
  onToggle: () => void;
  onPage: (page: number) => void;
}) {
  const { expanded, page } = view;
  const paged = expanded && (page > 0 || hasNext);
  if (!canExpand && !paged) return null;

  const go = (next: number) => {
    onPage(next);
    keepPlace(section);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {canExpand && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-0 text-xs"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => {
            onToggle();
            keepPlace(section);
          }}
        >
          {expanded ? "Show less" : "Show more"}
        </Button>
      )}
      {paged && (
        <nav
          aria-label={`${noun} pages`}
          className="ml-auto flex items-center gap-2"
        >
          <p
            aria-live="polite"
            className="text-xs font-medium text-muted-foreground tabular-nums"
          >
            Page {page + 1}
            {pageCount ? ` of ${pageCount}` : ""}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="data-disabled:pointer-events-none data-disabled:opacity-50"
            aria-label={`Previous ${noun} page`}
            focusableWhenDisabled
            disabled={busy || page === 0}
            onClick={() => go(page - 1)}
          >
            <ChevronLeft aria-hidden="true" data-icon="inline-start" />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="data-disabled:pointer-events-none data-disabled:opacity-50"
            aria-label={`Next ${noun} page`}
            focusableWhenDisabled
            disabled={busy || !hasNext}
            onClick={() => go(page + 1)}
          >
            Next
            <ChevronRight aria-hidden="true" data-icon="inline-end" />
          </Button>
        </nav>
      )}
    </div>
  );
}
