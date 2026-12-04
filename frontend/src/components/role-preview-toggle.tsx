"use client";

import { Eye, EyeOff } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/tooltip";
import { useMe } from "@/lib/query/queries/auth";
import { isAdminRole } from "@/lib/role-preview";
import { useUiStore } from "@/lib/stores/uiStore";
import { cn } from "@/lib/utils";

/**
 * Header icon that turns the admin role preview on and off. It renders from
 * the real role, so it stays available while previewing and the admin can
 * always end the preview. Styled to match the notification bell beside it.
 *
 * Its accessible name stays "View as user" and `aria-pressed` carries the
 * state. The visible label says what a click will do next.
 */
export function RolePreviewToggle() {
  const { actualRole, isPreviewing } = useMe();
  const setRolePreview = useUiStore((s) => s.setRolePreview);
  const clearRolePreview = useUiStore((s) => s.clearRolePreview);

  if (!isAdminRole(actualRole)) return null;

  return (
    <IconTooltip label={isPreviewing ? "Exit user preview" : "View as user"}>
      <button
        type="button"
        aria-label="View as user"
        aria-pressed={isPreviewing}
        onClick={() => {
          if (isPreviewing) clearRolePreview();
          else setRolePreview("user");
        }}
        className={cn(
          buttonVariants({ size: "sm" }),
          "relative w-9 rounded-[10px] bg-card px-0 text-black [box-shadow:0_2px_0_black] hover:bg-card/90 active:[box-shadow:0_0_0_black]",
        )}
      >
        {isPreviewing ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </IconTooltip>
  );
}
