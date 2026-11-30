"use client";

import { Scale, Trophy } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PhemeMark } from "@/components/pheme-logo";
import { TartanCoin } from "@/components/tartan-coin";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import {
  NEXT_COOKIE,
  NEXT_COOKIE_MAX_AGE,
  SESSION_EXPIRED,
  SIGN_IN_PATH,
  safeNextPath,
} from "@/lib/sign-in-redirect";
import { supabase } from "@/lib/supabase";

/** Keeps the return path for the OAuth callback; `/` clears it. */
function rememberNext(next: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const maxAge = next === "/" ? 0 : NEXT_COOKIE_MAX_AGE;
  // biome-ignore lint/suspicious/noDocumentCookie: read by the callback route on the server
  document.cookie = `${NEXT_COOKIE}=${encodeURIComponent(next)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

export default function SignInPage() {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [next, setNext] = useState("/");
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err) setError(err);
    setNext(safeNextPath(params.get("next")));
    setSessionExpired(params.get("reason") === SESSION_EXPIRED);
  }, []);

  if (!supabase) {
    return (
      <div className="mx-auto mt-8 max-w-md text-center">
        <h1 className="mb-4 text-2xl font-bold">Sign-in unavailable</h1>
        <p className="text-muted-foreground">
          The sign-in service is unavailable. Try again shortly.
        </p>
      </div>
    );
  }

  async function handleGoogleSignIn() {
    if (!supabase) return;
    setError(null);
    setLoading(true);

    try {
      rememberNext(next);
      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}${SIGN_IN_PATH}/callback`,
        },
      });
      if (signInError) throw signInError;
    } catch (err: unknown) {
      setError(parseApiError(err, "Something went wrong.").message);
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto mt-4 sm:mt-8 max-w-md">
      <div className="mb-4 text-center">
        <PhemeMark size={40} className="mx-auto" />
        <h1 className="mt-3 text-2xl font-bold">Welcome to Pheme</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Sign in with your CMU Google account to start predicting
        </p>
      </div>

      <div className="space-y-4 rounded-xl border border-border bg-card p-6">
        {sessionExpired && !error && (
          <output className="block rounded-lg bg-muted px-3 py-2 text-sm text-foreground">
            Your session has ended. Sign in again to continue.
          </output>
        )}
        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <Button
          size="lg"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full"
        >
          {loading ? <Spinner /> : "Continue with Google"}
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          Pheme uses your @andrew.cmu.edu email to create your account. Read the{" "}
          <Link href="/privacy-policy" className="underline">
            privacy policy
          </Link>{" "}
          and{" "}
          <Link href="/terms-of-service" className="underline">
            terms of service
          </Link>
        </p>
      </div>

      <ul className="mt-6 space-y-3 px-1">
        {[
          {
            icon: <TartanCoin size={16} />,
            tile: "bg-warning-foreground",
            title: "Predict with Tartan Coins",
            body: "Virtual coins only. Nothing to buy, nothing to cash out.",
          },
          {
            icon: <Scale className="size-4 text-success" />,
            tile: "bg-success/10",
            title: "Help resolve outcomes",
            body: "Vote on results and earn a share of the pool.",
          },
          {
            icon: <Trophy className="size-4 text-brand-accent" />,
            tile: "bg-brand-tint",
            title: "Climb the leaderboard",
            body: "Weekly points, top climbers and hot streaks.",
          },
        ].map((item) => (
          <li key={item.title} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${item.tile}`}
            >
              {item.icon}
            </span>
            <div>
              <p className="text-sm font-semibold">{item.title}</p>
              <p className="text-xs text-muted-foreground">{item.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
