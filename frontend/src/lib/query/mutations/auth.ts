import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { CreateProfileRequest, UserProfile } from "@/lib/types";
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
 * Copies `fields` from a profile save's response into the cached account.
 *
 * The profile endpoints return only the stored profile row. The wallet, claim
 * and streak fields that GET /auth/me computes come back as schema defaults
 * (`claimed_today: false`, `claim_eligible: true`, `claim_amount: 1000`), so
 * the response never replaces or seeds the cached account (#183).
 */
export function mergeSavedProfileFields(
  current: UserProfile | undefined,
  saved: UserProfile,
  fields: readonly (keyof UserProfile)[],
): UserProfile | undefined {
  if (!current) return current;
  const next: Record<string, unknown> = { ...current };
  for (const field of fields) {
    if (field in saved) next[field] = saved[field];
  }
  return next as unknown as UserProfile;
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
    onSuccess: (updated: UserProfile, body: ProfileUpdate) => {
      // Only the fields this save sent; everything else waits for the refetch.
      const saved = EDITABLE_PROFILE_FIELDS.filter((field) => field in body);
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

/** First sign-in setup; the app continues once the profile says it is done. */
export function useCompleteProfileSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProfileRequest) => api.createProfile(body),
    onSuccess: (updated) => {
      qc.setQueryData<UserProfile>(queryKeys.me, (current) =>
        mergeSavedProfileFields(current, updated, [
          "username",
          "display_name",
          "username_confirmed",
        ]),
      );
    },
    onSettled: () => invalidateAfterProfileUpdate(qc),
  });
}
