import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "../query/keys";
import { useMe } from "../query/queries/auth";
import { SessionGate } from "../SessionGate";
import { GUEST_USER } from "../SessionProvider";

const state = vi.hoisted(() => ({
  pathname: "/markets",
  session: {
    userId: "member" as string | null,
    isDemo: false,
    isLoading: false,
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("../SessionProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../SessionProvider")>()),
  useSession: () => state.session,
}));

function Account() {
  const { user } = useMe();
  return <p>{user.display_name}</p>;
}

describe("the root session gate", () => {
  it("shows the guest shell without using a cached account", () => {
    state.session = { userId: null, isDemo: true, isLoading: false };
    const client = new QueryClient();
    client.setQueryData(queryKeys.me, {
      ...GUEST_USER,
      id: "member",
      display_name: "Real member",
    });
    const html = renderToString(
      <QueryClientProvider client={client}>
        <SessionGate shell={<Account />}>Public market</SessionGate>
      </QueryClientProvider>,
    );
    expect(html).toContain("Guest");
    expect(html).toContain("Public market");
    expect(html).not.toContain("Real member");
  });

  it("waits for a signed-in profile and renders it once available", () => {
    state.session = { userId: "member", isDemo: false, isLoading: false };
    const client = new QueryClient();
    const tree = (
      <QueryClientProvider client={client}>
        <SessionGate shell={<Account />}>Market</SessionGate>
      </QueryClientProvider>
    );
    const loading = renderToString(tree);
    expect(loading).toContain("Checking your session");
    expect(loading).not.toContain("Guest");

    client.setQueryData(queryKeys.me, {
      ...GUEST_USER,
      id: "previous-member",
      display_name: "Previous member",
    });
    const mismatched = renderToString(tree);
    expect(mismatched).toContain("Could not load your account");
    expect(mismatched).not.toContain("Previous member");

    client.setQueryData(queryKeys.me, {
      ...GUEST_USER,
      id: "member",
      display_name: "Real member",
    });
    const ready = renderToString(tree);
    expect(ready).toContain("Real member");
    expect(ready).not.toContain("Guest");
  });

  it("leaves sign-in accessible when identity is unavailable", () => {
    state.pathname = "/sign-in";
    state.session = { userId: null, isDemo: false, isLoading: false };
    const html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <SessionGate shell={<Account />}>Sign-in form</SessionGate>
      </QueryClientProvider>,
    );
    expect(html).toContain("Sign-in form");
    expect(html).not.toContain("Guest");
  });

  it("asks a new user to confirm a username before the requested page", () => {
    state.pathname = "/markets/will-cmu-win-homecoming";
    state.session = { userId: "member", isDemo: false, isLoading: false };
    const client = new QueryClient();
    const unconfirmed = {
      ...GUEST_USER,
      id: "member",
      username: "user123",
      display_name: null,
      username_confirmed: false,
    };
    client.setQueryData(queryKeys.me, unconfirmed);
    const tree = (
      <QueryClientProvider client={client}>
        <SessionGate shell={<Account />}>Deep-linked market</SessionGate>
      </QueryClientProvider>
    );
    const setup = renderToString(tree);
    expect(setup).toContain("Choose your username");
    expect(setup).toContain('value="user123"');
    expect(setup).not.toContain("Deep-linked market");

    // Saving the profile reveals the same page, so the deep link survives.
    client.setQueryData(queryKeys.me, {
      ...unconfirmed,
      username_confirmed: true,
    });
    const done = renderToString(tree);
    expect(done).toContain("Deep-linked market");
    expect(done).not.toContain("Choose your username");
  });

  it("lets an existing user through without the setup step", () => {
    state.pathname = "/portfolio";
    state.session = { userId: "member", isDemo: false, isLoading: false };
    const client = new QueryClient();
    client.setQueryData(queryKeys.me, { ...GUEST_USER, id: "member" });
    const html = renderToString(
      <QueryClientProvider client={client}>
        <SessionGate shell={<Account />}>Portfolio</SessionGate>
      </QueryClientProvider>,
    );
    expect(html).toContain("Portfolio");
    expect(html).not.toContain("Choose your username");
  });
});
