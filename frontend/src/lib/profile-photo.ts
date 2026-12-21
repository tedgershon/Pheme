import { ApiError, type updateProfile } from "./api";

/** What a profile save does with the photo. */
export type PhotoChange =
  | { kind: "keep" }
  | { kind: "replace"; file: File }
  | { kind: "remove" };

/** A file in the user's folder of the public avatars bucket. */
export interface StoredPhoto {
  path: string;
  /** The public URL a profile names it by. */
  url: string;
}

/** The user's folder in the avatars bucket. */
export interface PhotoStore {
  list(): Promise<StoredPhoto[]>;
  /** Stores the file at a new path; it never replaces an existing file. */
  upload(file: File): Promise<StoredPhoto>;
  remove(paths: string[]): Promise<void>;
}

type ProfileUpdate = Parameters<typeof updateProfile>[0];

/**
 * Saves profile fields together with a photo change. The photo files follow
 * one ownership rule (#65, #228):
 *
 * - An upload goes to a new path, so the file a saved profile names never
 *   changes. The photo everyone sees changes only when the save naming the new
 *   file succeeds; a rejected save leaves the previous photo showing.
 * - Nothing is deleted before the profile save succeeds, so a saved profile
 *   never names a deleted file.
 * - Until its save is answered, a save owns the file it uploaded. If the API
 *   rejects the save, it deletes that file. If the outcome is unknown (no
 *   answer, or a server error), it keeps the file, since the profile may name
 *   it; a later photo save deletes it if not.
 * - After the save succeeds, it deletes the files that were in the folder when
 *   it started, other than the one its saved profile names. A file uploaded
 *   after it started belongs to a later save and is never deleted here.
 * - `leftover` files, which an earlier save replaced but could not delete, are
 *   deleted with this save. Files that still cannot be deleted are returned
 *   for the next save to retry; the profile save itself stands.
 */
export async function saveProfileWithPhoto({
  fields,
  photo,
  leftover,
  store,
  save,
}: {
  /** Changed profile fields other than the photo. */
  fields: Omit<ProfileUpdate, "avatar_url">;
  photo: PhotoChange;
  leftover: readonly string[];
  store: PhotoStore;
  save: (updates: ProfileUpdate) => Promise<{ avatar_url: string | null }>;
}): Promise<{ leftover: string[] }> {
  let replaced: string[] = [];
  if (photo.kind === "keep") {
    if (Object.keys(fields).length > 0) await save(fields);
  } else {
    const before = await store.list();
    const uploaded =
      photo.kind === "replace" ? await store.upload(photo.file) : null;
    let saved: { avatar_url: string | null };
    try {
      saved = await save({ ...fields, avatar_url: uploaded?.url ?? null });
    } catch (err) {
      if (uploaded && rejected(err)) {
        // A file left behind here is deleted by the next photo save.
        await store.remove([uploaded.path]).catch(() => {});
      }
      throw err;
    }
    replaced = before
      .filter((file) => file.url !== saved.avatar_url)
      .map((file) => file.path);
  }

  const unused = [...new Set([...leftover, ...replaced])];
  if (unused.length === 0) return { leftover: [] };
  try {
    await store.remove(unused);
    return { leftover: [] };
  } catch {
    return { leftover: unused };
  }
}

/** The API answered and refused the save, so nothing was stored. */
function rejected(err: unknown) {
  return err instanceof ApiError && err.status >= 400 && err.status < 500;
}
