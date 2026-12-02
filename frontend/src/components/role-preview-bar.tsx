"use client";

import { Eye } from "lucide-react";
import { useMe } from "@/lib/query/queries/auth";

// Shown under the navbar on every page while an admin previews the UI as a
// regular user, so the preview is never forgotten. It is a view: permissions
// are unchanged. The "View as user" icon in the header ends the preview.
export function RolePreviewBar() {
  const { isPreviewing } = useMe();

  if (!isPreviewing) return null;

  return (
    <div className="border-b border-border bg-muted text-muted-foreground">
      <p className="mx-auto flex max-w-7xl items-center gap-1.5 px-4 py-1 text-xs">
        <Eye size={12} className="shrink-0" />
        <span>Viewing as a user. Your admin permissions are unchanged.</span>
      </p>
    </div>
  );
}
