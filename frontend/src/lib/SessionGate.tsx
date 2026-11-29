"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { meQuery, ProfileContext } from "./query/queries/auth";
import { GUEST_USER, useSession } from "./SessionProvider";
import { isSignInPath } from "./sign-in-redirect";

export function SessionGate({
  children,
  shell,
}: {
  children: ReactNode;
  shell: ReactNode;
}) {
  const pathname = usePathname();
  const { userId, isDemo, isLoading } = useSession();
  const me = useQuery({ ...meQuery(), enabled: !!userId });
  const profile = isDemo ? GUEST_USER : me.data?.id === userId ? me.data : null;
  const pending = isLoading || (!!userId && me.isFetching && !profile);
  const signIn = isSignInPath(pathname);

  return (
    <>
      {profile && (
        <ProfileContext.Provider value={profile}>
          {shell}
          <main className="mx-auto mb-4 max-w-7xl px-4 pt-4">{children}</main>
        </ProfileContext.Provider>
      )}
      {!profile && (
        <main className="mx-auto mb-4 max-w-7xl px-4 pt-4">
          {signIn ? (
            children
          ) : pending ? (
            <output>Checking your session…</output>
          ) : (
            <div className="space-y-3">
              <p role="alert">
                {userId
                  ? "Could not load your account."
                  : "The sign-in service is unavailable."}
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  if (userId) void me.refetch();
                  else window.location.reload();
                }}
              >
                Try again
              </Button>
            </div>
          )}
        </main>
      )}
    </>
  );
}
