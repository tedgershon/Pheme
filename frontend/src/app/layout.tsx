import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { DailyClaimBanner } from "@/components/daily-claim-banner";
import { Navbar } from "@/components/navbar";
import { RolePreviewBar } from "@/components/role-preview-bar";
import { QueryProvider } from "@/lib/query/QueryProvider";
import { SessionProvider } from "@/lib/SessionProvider";
import { createServerSupabase } from "@/lib/supabase-server";
import type { UserProfile } from "@/lib/types";

export const metadata: Metadata = {
  title: "Pheme | CMU's Prediction Market",
  description: "A campus prediction market for the CMU community",
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION },
};

async function getInitialUser(): Promise<UserProfile | null> {
  try {
    const supabase = await createServerSupabase();
    if (!supabase) return null;

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
    const session = await supabase.auth.getSession();
    const token = session.data.session?.access_token;
    if (!token) return null;

    const res = await fetch(`${apiUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });

    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initialUser = await getInitialUser();

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans antialiased">
        <QueryProvider>
          <SessionProvider initialUser={initialUser}>
            <RolePreviewBar />
            <DailyClaimBanner />
            <Navbar />
            <main className="mx-auto max-w-7xl px-4 pt-4 mb-4">{children}</main>
            <footer className="mx-auto flex max-w-7xl gap-5 px-4 py-6 text-sm text-muted-foreground">
              <Link href="/privacy" className="underline">
                Privacy policy
              </Link>
              <Link href="/terms" className="underline">
                Terms of use
              </Link>
            </footer>
          </SessionProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
