import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import type {
  CreateProfileRequest,
  ProfileSaveResult,
  UserProfile,
} from "@/lib/types";
import {
  invalidateAfterClaim,
  invalidateAfterProfileUpdate,
} from "../invalidators";
import { queryKeys } from "../keys";
import { type RollbackContext, snapshotAndUpdate } from "../optimistic";

// optimistically bumps balance + flips claimed_today so the banner disappears
// right away, server reconciles on invalidate
export function useClaimDaily() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.claimDaily(),
    onSuccess: (res) => {
      qc.setQueryData<UserProfile>(queryKeys.me, (u) =>
        u
          ? {
              ...u,
              tartan_coin_balance: res.new_balance,
              claimed_today: true,
              claim_eligible: false,
            }
          : u,
      );
    },
    onSettled: () => invalidateAfterClaim(qc),
  });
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
 */
export function mergeSavedProfileFields(
  current: UserProfile | undefined,
  saved: ProfileSaveResult,
  fields: readonly SavedProfileField[],
): UserProfile | undefined {
  if (!current) return current;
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
    mutationFn: (body: ProfileUpdate) => api.updateProfile(body),
    onMutate: async (body: ProfileUpdate): Promise<RollbackContext> => {
      const me = await snapshotAndUpdate<UserProfile>(
        qc,
        queryKeys.me,
        (u) => u && ({ ...u, ...body } as UserProfile),
      );
      return { rollbacks: [me.rollback] };
    },
    onSuccess: (updated: ProfileSaveResult, body: ProfileUpdate) => {
      // Only the fields this save sent; everything else waits for the refetch.
      const saved: SavedProfileField[] = EDITABLE_PROFILE_FIELDS.filter(
        (field) => field in body,
      );
      qc.setQueryData<UserProfile>(queryKeys.me, (current) =>
        mergeSavedProfileFields(current, updated, saved),
      );
    },
    onError: (
      _e: unknown,
      _v: ProfileUpdate,
      ctx: RollbackContext | undefined,
    ) => {
      ctx?.rollbacks.forEach((r) => {
        r();
      });
    },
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
    mutationFn: (body: CreateProfileRequest) => api.createProfile(body),
    onSuccess: (updated: ProfileSaveResult) => {
      qc.setQueryData<UserProfile>(queryKeys.me, (current) =>
        mergeSavedProfileFields(current, updated, [
          "username",
          "display_name",
          "username_confirmed",
        ]),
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
