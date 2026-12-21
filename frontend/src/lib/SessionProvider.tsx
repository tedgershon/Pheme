"use client";

import * as Sentry from "@sentry/nextjs";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isRejectedSession } from "./auth-errors";
import { resetAfterSessionChange } from "./query/invalidators";
import { queryKeys } from "./query/keys";
import { supabase } from "./supabase";
import type { UserProfile } from "./types";

// DEMO MODE: GUEST_USER is the frontend-only sentinel that lets signed-out
// visitors render the app shell as if logged in (see docs/
// AUTHZ_MATRIX.md section 2 for the demo role definition). The backend never
// sees this user -- any actual API call from a demo client is `anon` from
// the backend's perspective. Do not extend this with backend writes.
export const GUEST_USER: UserProfile = {
  id: "00000000-0000-0000-0000-000000000000",
  andrew_id: "",
  username: "guest",
  display_name: "Guest",
  username_confirmed: true,
  tartan_coin_balance: 0,
  created_at: new Date().toISOString(),
  claimed_today: false,
  current_streak: null,
  longest_streak: null,
  role: "user",
  claim_eligible: false,
  claim_amount: 0,
  above_cap: false,
  equipped_badges: {},
  avatar_url: null,
  avatar_revision: 0,
};

interface SessionContextValue {
  userId: string | null;
  isDemo: boolean;
  isLoading: boolean;
  signOut: () => Promise<void>;
}

const SessionCtx = createContext<SessionContextValue>({
  userId: null,
  isDemo: false,
  isLoading: false,
  signOut: async () => {},
});

export function useSession() {
  return useContext(SessionCtx);
}

// session-shell provider — holds only auth-session bits
// profile data lives in the me query (useMe), never here
export function SessionProvider({
  children,
  initialUser,
}: {
  children: ReactNode;
  initialUser?: UserProfile | null;
}) {
  const qc = useQueryClient();
  // undefined means the current browser identity has not been established.
  const [userId, setUserId] = useState<string | null | undefined>(
    initialUser === null ? null : initialUser?.id,
  );
  const [isLoading, setIsLoading] = useState(
    initialUser === undefined && !!supabase,
  );

  // seed the me cache from SSR-fetched user so the first paint has real data
  // and nothing else has to know about the initialUser prop
  useState(() => {
    if (initialUser) qc.setQueryData(queryKeys.me, initialUser);
  });

  // track the last user id we've seen so onAuthStateChange only invalidates
  // when the user actually changes — supabase fires INITIAL_SESSION and
  // TOKEN_REFRESHED without an actual transition, we want to ignore those
  const lastUserIdRef = useRef<string | null>(initialUser?.id ?? null);

  const acceptUser = useCallback(
    (nextId: string | null) => {
      if (lastUserIdRef.current !== nextId) {
        lastUserIdRef.current = nextId;
        void resetAfterSessionChange(qc);
      }
      setUserId(nextId);
      setIsLoading(false);
      Sentry.setUser(nextId ? { id: nextId } : null);
    },
    [qc],
  );

  useEffect(() => {
    if (!supabase) return;
    let disposed = false;
    let receivedUpdate = false;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // The SDK also emits INITIAL_SESSION with null when initialization fails.
      if (event === "INITIAL_SESSION") return;
      receivedUpdate = true;
      acceptUser(session?.user.id ?? null);
    });

    const unavailable = () => {
      if (disposed || receivedUpdate) return;
      setUserId(undefined);
      setIsLoading(false);
      Sentry.setUser(null);
    };
    const client = supabase;
    void Promise.resolve()
      .then(() => client.auth.getSession())
      .then(({ data, error }) => {
        if (disposed || receivedUpdate) return;
        if (error) {
          if (isRejectedSession(error)) acceptUser(null);
          else unavailable();
          return;
        }
        acceptUser(data.session?.user.id ?? null);
      })
      .catch(unavailable);

    return () => {
      disposed = true;
      subscription.unsubscribe();
    };
  }, [acceptUser]);

  const signOut = useCallback(async () => {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    }
    acceptUser(null);
  }, [acceptUser]);

  const value = useMemo(
    () => ({
      userId: userId ?? null,
      isDemo: userId === null,
      isLoading,
      signOut,
    }),
    [userId, isLoading, signOut],
  );

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
