"use client";

import { type RefObject, useState } from "react";
import { PageNumbers } from "@/components/page-numbers";
import { Button } from "@/components/ui/button";
import type { SectionView } from "@/lib/section-pages";
import { cn } from "@/lib/utils";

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

export function SectionPager({
  noun,
  listId,
  section,
  view,
  canExpand,
  pageCount,
  busy = false,
  onToggle,
  onPage,
  className,
}: {
  /** "positions": names the controls, as two sections share the page. */
  noun: string;
  listId: string;
  section: RefObject<HTMLElement | null>;
  view: SectionView;
  /** More entries than the preview holds. */
  canExpand: boolean;
  pageCount: number;
  /** A page is loading: hold both directions until it settles. */
  busy?: boolean;
  onToggle: () => void;
  onPage: (page: number) => void;
  /** Adjusts the inset to the list above, as for one with a border. */
  className?: string;
}) {
  const { expanded, page } = view;
  const paged = expanded && pageCount > 1;
  if (!canExpand && !paged) return null;

  const go = (next: number) => {
    onPage(next);
    keepPlace(section);
  };
  return (
    // Inset like the rows above, so the controls line up with their titles.
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 pl-4",
        className,
      )}
    >
      {canExpand && (
        <Button
          variant="ghost"
          size="sm"
          // Plain text: no box at rest, on hover or while expanded.
          className="h-7 px-0 text-xs hover:bg-transparent hover:underline aria-expanded:bg-transparent dark:hover:bg-transparent"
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
        <PageNumbers
          label={`${noun} pages`}
          page={page}
          count={pageCount}
          onPage={go}
          busy={busy}
          // Its padding holds the buttons' focus rings; start the first
          // button, not the padding, at the inset.
          className="-ml-1"
        />
      )}
    </div>
  );
}
