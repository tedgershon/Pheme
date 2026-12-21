import {
  mutationOptions,
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import type {
  CreateProfileRequest,
  ProfileSaveResult,
  ProfileUpdateResult,
  UserProfile,
} from "@/lib/types";
import {
  invalidateAfterClaim,
  invalidateAfterProfileUpdate,
} from "../invalidators";
import { queryKeys } from "../keys";
import { beginCacheWrite, type CacheWrite, sendInOrder } from "../optimistic";

/** A mutation's write to the cached account. */
type AccountWrite = { me: CacheWrite<UserProfile> };

/** The useClaimDaily options, separate so tests can run them without React. */
export function claimDailyOptions(qc: QueryClient) {
  return mutationOptions({
    // After any bet or claim started earlier: its new balance then includes
    // their stakes, and no stake still pending is in it.
    mutationFn: () => sendInOrder(qc, "wallet", () => api.claimDaily()),
    // Nothing shows before the answer. The write is opened here so that the
    // result keeps any change still pending on top of it, and is dropped if
    // the session changes first.
    onMutate: async (): Promise<AccountWrite> => ({
      me: await beginCacheWrite<UserProfile>(qc, queryKeys.me),
    }),
    // The new balance and claimed state show at once, so the banner and popup
    // close; the refetch brings the rest of the account.
    onSuccess: (res, _v, ctx) => {
      ctx?.me.commit(() => ({
        tartan_coin_balance: res.new_balance,
        claimed_today: true,
        claim_eligible: false,
      }));
    },
    onSettled: () => invalidateAfterClaim(qc),
  });
}

export function useClaimDaily() {
  const qc = useQueryClient();
  return useMutation(claimDailyOptions(qc));
}

type ProfileUpdate = Parameters<typeof api.updateProfile>[0];

/** The fields PATCH /auth/profile can save. */
const EDITABLE_PROFILE_FIELDS = [
  "username",
  "display_name",
  "equipped_badges",
  "avatar_url",
] as const satisfies readonly (keyof ProfileUpdate & keyof UserProfile)[];

/**
 * The profile fields a save may copy into the cached account: the ones a save
 * can change, plus the setup confirmation the first sign-in save sets. The
 * wallet, claim and streak fields are not in this list, so no call can pass
 * them to `mergeSavedProfileFields`.
 */
export type SavedProfileField =
  | (typeof EDITABLE_PROFILE_FIELDS)[number]
  | "username_confirmed";

/**
 * Copies `fields` from a profile save's result into the cached account.
 *
 * A save returns only the stored profile (#222), and a typed `ProfileSaveResult`
 * is not assignable to `UserProfile`, so it cannot be cached as the account.
 * Everything the save did not send, and all of the wallet, claim and streak
 * fields that GET /auth/me computes, stays as cached until the refetch (#183).
 * With no cached account there is nothing to copy into, and the save seeds none.
 * A save for another account, such as one that finished after a session
 * change, is not copied either.
 */
export function mergeSavedProfileFields(
  current: UserProfile | undefined,
  saved: ProfileSaveResult,
  fields: readonly SavedProfileField[],
): UserProfile | undefined {
  if (!current || current.id !== saved.id) return current;
  const next: UserProfile = { ...current };
  for (const field of fields) {
    // An absent field is left alone; null is a saved value, such as a cleared name.
    if (field in saved) Object.assign(next, { [field]: saved[field] });
  }
  return next;
}

/** The useUpdateProfile options, separate so tests can run them without React. */
export function updateProfileOptions(qc: QueryClient) {
  return {
    // Each save replaces whole fields, such as the badge map, so saves from
    // any page reach the server in the order they started.
    mutationFn: (body: ProfileUpdate) =>
      sendInOrder(qc, "profile", () => api.updateProfile(body)),
    // The sent fields show at once. A failure takes back only those fields, so
    // a balance or claim that completed meanwhile stays.
    onMutate: async (body: ProfileUpdate): Promise<AccountWrite> => ({
      me: await beginCacheWrite<UserProfile>(qc, queryKeys.me, () => body),
    }),
    onSuccess: (
      updated: ProfileUpdateResult,
      body: ProfileUpdate,
      ctx: AccountWrite | undefined,
    ) => {
      // Only the fields this save sent; everything else waits for the refetch.
      const saved: SavedProfileField[] = EDITABLE_PROFILE_FIELDS.filter(
        (field) => field in body,
      );
      ctx?.me.commit(
        (current) => mergeSavedProfileFields(current, updated, saved) ?? {},
      );
    },
    onError: (_e: unknown, _v: ProfileUpdate, ctx: AccountWrite | undefined) =>
      ctx?.me.rollback(),
    onSettled: () => invalidateAfterProfileUpdate(qc),
  };
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation(updateProfileOptions(qc));
}

/** The useCompleteProfileSetup options, separate so tests can run them without React. */
export function completeProfileSetupOptions(qc: QueryClient) {
  return {
    mutationFn: (body: CreateProfileRequest) =>
      sendInOrder(qc, "profile", () => api.createProfile(body)),
    // Not optimistic: setup completes only once the server has saved it.
    onMutate: async (): Promise<AccountWrite> => ({
      me: await beginCacheWrite<UserProfile>(qc, queryKeys.me),
    }),
    onSuccess: (
      updated: ProfileSaveResult,
      _v: CreateProfileRequest,
      ctx: AccountWrite | undefined,
    ) => {
      ctx?.me.commit(
        (current) =>
          mergeSavedProfileFields(current, updated, [
            "username",
            "display_name",
            "username_confirmed",
          ]) ?? {},
      );
    },
    onSettled: () => invalidateAfterProfileUpdate(qc),
  };
}

/** First sign-in setup; the app continues once the profile says it is done. */
export function useCompleteProfileSetup() {
  const qc = useQueryClient();
  return useMutation(completeProfileSetupOptions(qc));
}
