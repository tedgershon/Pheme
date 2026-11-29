/** Preserve Auth sessions when the token endpoint is temporarily unavailable. */
export const supabaseFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.status !== 429 && response.status < 500) return response;

  const url = new URL(input instanceof Request ? input.url : input);
  if (
    url.pathname.endsWith("/auth/v1/token") &&
    url.searchParams.get("grant_type") === "refresh_token"
  ) {
    // Auth treats network failures as retryable and retains the session.
    // Its built-in HTTP retry list covers only 502, 503, and 504.
    throw new Error("The sign-in service is temporarily unavailable.");
  }
  return response;
};
