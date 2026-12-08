"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import type * as React from "react";

/**
 * Shares one hover delay across the app's tooltips, so moving the pointer
 * between neighbouring icons shows the next label without waiting again.
 */
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return <Tooltip.Provider>{children}</Tooltip.Provider>;
}

/**
 * A short visible label for an icon-only control, shown on pointer hover and
 * on keyboard focus (#149).
 *
 * - It is visual only. The control keeps its own accessible name, which
 *   should contain `label`, so a screen reader hears the name once. A toggle
 *   keeps one name and reports its state with `aria-pressed` instead.
 * - A touch tap never opens it, so a single tap still performs the action.
 * - It stays open while the pointer is over the control or the label. Escape
 *   hides it and leaves focus on the control; a click also hides it. A press
 *   on the label itself does nothing.
 *
 * `children` is the control itself: one element that accepts a ref and
 * spreads its props, such as a `<button>`, `<Link>` or `<Button>`.
 */
export function IconTooltip({
  label,
  children,
  disabled = false,
  side = "bottom",
  anchor,
  alignOffset,
}: {
  label: string;
  children: React.ReactElement<Record<string, unknown>>;
  /** Hide the label, for example while the control's own menu is open. */
  disabled?: boolean;
  side?: "top" | "bottom" | "left" | "right";
  anchor?: Tooltip.Positioner.Props["anchor"];
  alignOffset?: number;
}) {
  return (
    <Tooltip.Root disabled={disabled}>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          anchor={anchor}
          alignOffset={alignOffset}
          side={side}
          sideOffset={8}
          className="z-[80]"
        >
          {/* The label is portaled out of the DOM but not out of the React
              tree. A press on it must not reach the menu's click-outside
              listener, nor bubble to a link around the control. */}
          <Tooltip.Popup
            data-slot="tooltip"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="max-w-56 origin-[var(--transform-origin)] rounded-md border border-white/20 bg-popover-foreground px-2 py-1 text-xs font-medium text-popover shadow-md transition-[opacity,scale] duration-150 ease-out data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[instant]:duration-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0"
          >
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
