import { Globe, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Who can see a profile field: "Private" (only you) or a public label. A
 * status label only; it is not a control.
 */
export function VisibilityPill({
  visibility,
  label,
  id,
  className,
}: {
  visibility: "private" | "public";
  /** Defaults to "Private" or "Public". */
  label?: ReactNode;
  id?: string;
  className?: string;
}) {
  const Icon = visibility === "private" ? Lock : Globe;
  return (
    <span
      id={id}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full bg-muted py-0.5 pr-2 pl-1.5 text-[11px] leading-[14px] font-semibold text-muted-foreground",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-[11px]" />
      {label ?? (visibility === "private" ? "Private" : "Public")}
    </span>
  );
}
