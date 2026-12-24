import type { Metadata } from "next";
import "./globals.css";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DailyClaimBanner } from "@/features/daily-claim/daily-claim-banner";
import { DailyClaimModal } from "@/features/daily-claim/daily-claim-modal";
import { Navbar } from "@/features/navigation/navbar";
import { RolePreviewBar } from "@/features/role-preview/role-preview-bar";
import { isRejectedSession } from "@/lib/auth-errors";
import { QueryProvider } from "@/lib/query/QueryProvider";
import { SessionGate } from "@/lib/SessionGate";
import { SessionProvider } from "@/lib/SessionProvider";
import { createServerSupabase } from "@/lib/server/supabase-server";
import type { UserProfile } from "@/lib/types";

export const metadata: Metadata = {
  title: "Pheme | CMU's Prediction Market",
  description: "A campus prediction market for the CMU community",
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION },
};

async function getInitialUser(): Promise<UserProfile | null | undefined> {
  try {
    const supabase = await createServerSupabase();
    if (!supabase) return undefined;

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError) return isRejectedSession(userError) ? null : undefined;
    if (!user) return null;

    const apiUrl = process.env.NEXT_PUBLIC_API_URL;
    if (!apiUrl) return undefined;
    const session = await supabase.auth.getSession();
    const token = session.data.session?.access_token;
    if (session.error || !token || session.data.session?.user.id !== user.id) {
      return undefined;
    }

    const res = await fetch(`${apiUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });

    if (!res.ok) return undefined;
    const profile: UserProfile = await res.json();
    return profile?.id === user.id ? profile : undefined;
  } catch {
    return undefined;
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
          <TooltipProvider>
            <SessionProvider initialUser={initialUser}>
              <SessionGate
                shell={
                  <>
                    <Navbar />
                    <RolePreviewBar />
                    <DailyClaimBanner />
                    <DailyClaimModal />
                  </>
                }
              >
                {children}
              </SessionGate>
            </SessionProvider>
          </TooltipProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
