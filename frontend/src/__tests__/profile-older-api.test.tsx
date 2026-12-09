// A preview frontend can be connected to the production API before that API
// returns usernames (#160). The profile pages must still render.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import EditProfilePage from "@/app/profile/edit/page";
import { IdentityList } from "@/components/profile-identity";
import { ProfileContext } from "@/lib/query/queries/auth";
import { GUEST_USER } from "@/lib/SessionProvider";
import type { UserProfile } from "@/lib/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/profile/edit",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: null }));
vi.mock("@/lib/SessionProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/SessionProvider")>()),
  useSession: () => ({
    userId: "member",
    isDemo: false,
    isLoading: false,
    signOut: async () => {},
  }),
}));

function render(profile: UserProfile) {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileContext.Provider value={profile}>
        <EditProfilePage />
      </ProfileContext.Provider>
    </QueryClientProvider>,
  );
}

const current: UserProfile = {
  ...GUEST_USER,
  id: "member",
  andrew_id: "member1",
  username: "member1name",
  display_name: "Member",
};

describe("Edit profile", () => {
  it("shows the username, display name and locked Andrew ID", () => {
    const html = render(current);
    expect(html).toContain('value="member1name"');
    expect(html).toContain('value="Member"');
    expect(html).toContain('value="member1"');
  });

  it("still renders against an API without usernames", () => {
    const { username: _u, username_confirmed: _c, ...older } = current;
    const html = render({ ...older, display_name: "Member" } as UserProfile);
    expect(html).toContain('value="Member"');
    expect(html).toContain('value="member1"');
    expect(html).not.toContain(">Username<");
  });

  it("leaves the username row out of the overview against an older API", () => {
    const html = renderToString(<IdentityList andrewId="member1" />);
    expect(html).toContain("member1");
    expect(html).not.toContain("Username");
  });
});
