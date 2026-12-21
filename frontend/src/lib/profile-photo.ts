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
  /** The file in the user's folder that a public URL names; null for any other URL. */
  pathOf(url: string): string | null;
  /** Stores the file at a new path; it never replaces an existing file. */
  upload(file: File): Promise<StoredPhoto>;
  remove(paths: string[]): Promise<void>;
}

type ProfileUpdate = Parameters<typeof updateProfile>[0];

/**
 * How a save ended. `leftover` lists the files no profile names any more
 * that could not be deleted yet; the next save retries them.
 */
export type PhotoSaveOutcome =
  | { saved: true; leftover: string[] }
  | { saved: false; error: unknown; leftover: string[] };

/**
 * Saves profile fields together with a photo change. The photo files follow
 * one ownership rule (#65, #228):
 *
 * - An upload goes to a new path, so the file a saved profile names never
 *   changes. The photo everyone sees changes only when the save naming the new
 *   file succeeds; a rejected save leaves the previous photo showing.
 * - Nothing is deleted before the profile save succeeds, so a saved profile
 *   never names a deleted file.
 * - A save deletes only files it knows no profile can name again, since every
 *   save names a new upload or no photo:
 *   - the photo the API says this save replaced. The API reports each
 *     replaced photo to exactly one save, also when saves in two tabs overlap;
 *   - the photo this tab saw saved before, once the account names another;
 *   - its own upload, if the API refused the save.
 *   It never deletes another file in the folder: one may be another tab's
 *   upload whose save is still on its way.
 * - When the outcome is unknown (no answer, or a server error), the save
 *   keeps its upload, since the profile may name it.
 * - `leftover` files, which an earlier save could not delete, are deleted
 *   with this save. Files that still cannot be deleted are returned for the
 *   next save to retry; the profile save itself stands.
 */
export async function saveProfileWithPhoto({
  fields,
  photo,
  leftover,
  store,
  save,
  savedPhoto,
}: {
  /** Changed profile fields other than the photo. */
  fields: Omit<ProfileUpdate, "avatar_url">;
  photo: PhotoChange;
  leftover: readonly string[];
  store: PhotoStore;
  save: (updates: ProfileUpdate) => Promise<{
    avatar_url: string | null;
    replaced_avatar_url: string | null;
  }>;
  /** The photo the cached account names now, read before and after the save. */
  savedPhoto: () => string | null;
}): Promise<PhotoSaveOutcome> {
  const unused = new Set(leftover);
  const retire = (url: string | null) => {
    const path = url === null ? null : store.pathOf(url);
    if (path) unused.add(path);
  };
  let failure: { error: unknown } | null = null;
  try {
    if (photo.kind === "keep") {
      if (Object.keys(fields).length > 0) await save(fields);
    } else {
      const before = savedPhoto();
      const uploaded =
        photo.kind === "replace" ? await store.upload(photo.file) : null;
      try {
        const saved = await save({
          ...fields,
          avatar_url: uploaded?.url ?? null,
        });
        retire(saved.replaced_avatar_url);
        // Another tab may have replaced it first; that save reported it too.
        if (before !== saved.avatar_url) retire(before);
      } catch (err) {
        if (rejected(err)) {
          if (uploaded) unused.add(uploaded.path);
        } else if (before !== savedPhoto()) {
          // Unanswered, but the refetched account names another photo now,
          // so the one from before is replaced for good.
          retire(before);
        }
        throw err;
      }
    }
  } catch (error) {
    failure = { error };
  }

  const remaining = await removeAll(store, [...unused]);
  return failure
    ? { saved: false, error: failure.error, leftover: remaining }
    : { saved: true, leftover: remaining };
}

async function removeAll(store: PhotoStore, paths: string[]) {
  if (paths.length === 0) return [];
  try {
    await store.remove(paths);
    return [];
  } catch {
    return paths;
  }
}

/** The API answered and refused the save, so nothing was stored. */
function rejected(err: unknown) {
  return err instanceof ApiError && err.status >= 400 && err.status < 500;
}

const leftoverKey = (userId: string) => `pheme.unusedPhotos.${userId}`;

/**
 * Photo files a save could not delete, kept on this device for each account,
 * so leaving the editor does not lose them; the next save deletes them.
 * Storage policies let only their owner delete them.
 */
export const leftoverPhotos = {
  read(userId: string): string[] {
    try {
      const stored: unknown = JSON.parse(
        window.localStorage.getItem(leftoverKey(userId)) ?? "[]",
      );
      return Array.isArray(stored)
        ? stored.filter(
            (path): path is string =>
              typeof path === "string" && path.startsWith(`${userId}/`),
          )
        : [];
    } catch {
      return [];
    }
  },
  write(userId: string, paths: readonly string[]) {
    try {
      if (paths.length > 0) {
        window.localStorage.setItem(leftoverKey(userId), JSON.stringify(paths));
      } else {
        window.localStorage.removeItem(leftoverKey(userId));
      }
    } catch {
      // Storage unavailable: the list lasts while the editor stays open.
    }
  },
};
