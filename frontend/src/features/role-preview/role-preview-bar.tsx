"use client";

import { Eye, X } from "lucide-react";
import { IconTooltip } from "@/components/ui/tooltip";
import { useMe } from "@/lib/query/queries/auth";
import { useUiStore } from "@/lib/stores/uiStore";

// Shown under the navbar while an admin previews the UI as a regular user, so
// the preview is never forgotten. It is a view: permissions are unchanged. The
// "View as user" icon in the header ends the preview; the X button only hides
// this bar until the preview is next turned on.
export function RolePreviewBar() {
  const { isPreviewing } = useMe();
  const dismissed = useUiStore((s) => s.rolePreviewBarDismissed);
  const dismiss = useUiStore((s) => s.dismissRolePreviewBar);

  if (!isPreviewing || dismissed) return null;

  return (
    <section
      aria-label="User preview"
      className="border-b border-border bg-muted text-muted-foreground"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-1">
        <p className="flex items-center gap-1.5 text-[13px]">
          <Eye size={14} className="shrink-0" />
          <span>Viewing as a user. Your admin permissions are unchanged.</span>
        </p>
        <IconTooltip label="Close">
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close"
            className="-mr-1 shrink-0 rounded-md p-1 opacity-60 transition-opacity hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        </IconTooltip>
      </div>
    </section>
  );
}
