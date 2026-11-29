import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import {
  NEXT_COOKIE,
  SIGN_IN_PATH,
  safeNextPath,
} from "@/lib/sign-in-redirect";
import { supabaseFetch } from "@/lib/supabase-fetch";

function readNext(raw: string | undefined): string {
  if (!raw) return "/";
  try {
    return safeNextPath(decodeURIComponent(raw));
  } catch {
    return "/";
  }
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");

  const cookieStore = await cookies();
  // Set by the sign-in page; validated so the callback is never an open redirect.
  const next = readNext(cookieStore.get(NEXT_COOKIE)?.value);
  cookieStore.delete(NEXT_COOKIE);

  function failed(message: string) {
    const params = new URLSearchParams({
      error: message,
      reason: "oauth_failed",
    });
    if (next !== "/") params.set("next", next);
    return redirect(`${SIGN_IN_PATH}?${params}`);
  }

  function redirect(destination: string) {
    // A relative Location stays on the browser's origin behind a proxy.
    return new NextResponse(null, {
      status: 307,
      headers: { Location: destination, "Cache-Control": "no-store" },
    });
  }

  if (code) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      return failed("The sign-in service is unavailable.");
    }

    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      global: { fetch: supabaseFetch },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          cookiesToSet: {
            name: string;
            value: string;
            options: Record<string, unknown>;
          }[],
        ) {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        },
      },
    });

    try {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return failed("Could not authenticate");
    } catch {
      return failed("Could not authenticate");
    }

    let destination = next;
    if (destination === "/") {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!error && data.user) {
          const { data: profile, error: roleError } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", data.user.id)
            .single();
          if (
            !roleError &&
            (profile?.role === "admin" || profile?.role === "super_admin")
          ) {
            destination = "/admin";
          }
        }
      } catch {
        // Auth succeeded, so an unavailable role lookup falls back to home.
      }
    }
    return redirect(destination);
  }

  return failed("Could not authenticate");
}
