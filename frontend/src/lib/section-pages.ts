// Positions and Transaction History on Portfolio show a short preview, and
// page through the whole list once expanded (#184).

export const PREVIEW_SIZE = 5;
export const POSITIONS_PAGE_SIZE = 10;
export const TRANSACTIONS_PAGE_SIZE = 15;

export interface SectionView {
  expanded: boolean;
  /** Zero-based; always 0 in the preview. */
  page: number;
}

/**
 * The rows a section shows from a list it holds in full, and its paging. A
 * page past the end, as after the list shrinks, shows the last page.
 */
export function slicePage<T>(
  items: readonly T[],
  { expanded, page }: SectionView,
  pageSize: number,
) {
  const canExpand = items.length > PREVIEW_SIZE;
  if (!expanded) {
    return {
      rows: items.slice(0, PREVIEW_SIZE),
      page: 0,
      pageCount: 1,
      canExpand,
    };
  }
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const shown = Math.min(Math.max(page, 0), pageCount - 1);
  return {
    rows: items.slice(shown * pageSize, (shown + 1) * pageSize),
    page: shown,
    pageCount,
    canExpand,
  };
}

/** The rows to ask the server for: the preview, or one expanded page. */
export function pageWindow({ expanded, page }: SectionView, pageSize: number) {
  return expanded
    ? { size: pageSize, page: Math.max(page, 0) }
    : { size: PREVIEW_SIZE, page: 0 };
}

/**
 * Splits a response that asked for one row more than a page holds, so a full
 * last page is told apart from one with more after it.
 */
export function splitLookahead<T>(rows: readonly T[], size: number) {
  return { rows: rows.slice(0, size), hasNext: rows.length > size };
}
