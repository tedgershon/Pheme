import { afterEach, describe, expect, it, vi } from "vitest";
import { supabaseFetch } from "../supabase-fetch";

const authUrl = "https://supabase.example/auth/v1/token";
const refreshUrl = `${authUrl}?grant_type=refresh_token`;

afterEach(() => vi.unstubAllGlobals());

describe("Supabase token refresh transport", () => {
  it.each([429, 500, 503])(
    "treats refresh HTTP %s as retryable",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(null, { status })),
      );
      await expect(supabaseFetch(refreshUrl)).rejects.toThrow(
        "temporarily unavailable",
      );
    },
  );

  it.each([
    [refreshUrl, 400],
    [`${authUrl}?grant_type=pkce`, 500],
    ["https://supabase.example/rest/v1/profiles", 500],
  ])("passes the response through for %s HTTP %s", async (url, status) => {
    const response = new Response(null, { status });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(supabaseFetch(url)).resolves.toBe(response);
  });
});
