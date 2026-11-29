import { queryOptions } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";
import * as api from "@/lib/api";
import { applyRolePreview } from "@/lib/role-preview";
import { useSession } from "@/lib/SessionProvider";
import { useUiStore } from "@/lib/stores/uiStore";
import type { UserProfile } from "@/lib/types";
import { queryKeys } from "../keys";
import { STALE } from "../staleTimes";

// meQuery is the single source of truth for profile data
// nothing should mirror this into zustand or context state
export const meQuery = () =>
  queryOptions({
    queryKey: queryKeys.me,
    queryFn: () => api.getMe(),
    staleTime: STALE.ME,
    // Auth recovery already handles one credential refresh per request.
    retry: false,
  });

export const ProfileContext = createContext<UserProfile | null>(null);

// This is also the one place admin role preview is applied: while a preview
// is on, `user` carries role "user" and every existing role check follows it.
// `actualRole` is the real role, for the preview toggle and indicator only
// (a preview never changes the server role or any API call). The demo
// session ignores the store.
export function useMe() {
  const { isDemo } = useSession();
  const preview = useUiStore((s) => s.rolePreview);
  const profile = useContext(ProfileContext);
  const user = useMemo(
    () => profile && applyRolePreview(profile, isDemo ? null : preview),
    [profile, isDemo, preview],
  );
  if (!profile || !user) {
    throw new Error("useMe requires SessionGate");
  }
  return {
    user,
    actualRole: profile.role,
    isPreviewing: user !== profile,
  };
}
