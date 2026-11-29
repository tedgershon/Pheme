import { isAuthSessionMissingError } from "@supabase/supabase-js";

/** Only a known credential rejection can establish that a session ended. */
export function isRejectedSession(error: unknown): boolean {
  if (isAuthSessionMissingError(error)) return true;
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return (
    error.code === "bad_jwt" ||
    error.code === "session_expired" ||
    error.code === "session_not_found" ||
    error.code === "refresh_token_not_found" ||
    error.code === "refresh_token_already_used" ||
    error.code === "user_not_found" ||
    error.code === "user_banned"
  );
}
