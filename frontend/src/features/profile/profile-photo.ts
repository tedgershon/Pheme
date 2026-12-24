import { ApiError, type updateProfile } from "@/lib/api";
import { sessionChanged } from "@/lib/query/optimistic";
import type { ProfileUpdateResult, UserProfile } from "@/lib/types";

/** What a profile save does with the photo. */
export type PhotoChange =
  | { kind: "keep" }
  | { kind: "replace"; file: File }
  | { kind: "remove" };

export interface StoredPhoto {
  path: string;
  url: string;
}

/** The user's folder in the avatars bucket. */
export interface PhotoStore {
  pathOf(url: string): string | null;
  list(): Promise<string[]>;
  upload(file: File, revision: number): Promise<StoredPhoto>;
  remove(paths: string[]): Promise<void>;
}

type ProfileUpdate = Parameters<typeof updateProfile>[0];
type SavedPhoto = Pick<UserProfile, "avatar_url" | "avatar_revision">;

function savedPhoto({ avatar_url, avatar_revision }: SavedPhoto): SavedPhoto {
  return { avatar_url, avatar_revision };
}

interface CleanupJob {
  paths: string[];
  sweep?: SavedPhoto;
}

export interface PhotoCleanupQueue {
  add(job: CleanupJob): void;
  entries(): Array<[string, CleanupJob]>;
  complete(key: string): void;
}

/**
 * These paths can no longer be published by an editor. The server advances
 * the revision on every photo change and refuses uploads from older revisions.
 * Fixed names predate revisioned uploads. Keep the photo named by the
 * confirmed snapshot even when its upload revision is older.
 */
async function retiredPaths(store: PhotoStore, state: SavedPhoto) {
  const current = state.avatar_url ? store.pathOf(state.avatar_url) : null;
  return (await store.list()).filter((path) => {
    if (path === current) return false;
    const name = path.slice(path.lastIndexOf("/") + 1);
    const versioned = /^avatar-v(\d+)-[0-9a-f]{16}\./.exec(name);
    return versioned
      ? Number(versioned[1]) < state.avatar_revision
      : /^avatar(?:-[0-9a-f]{16})?\./.test(name);
  });
}

async function retryCleanup(
  store: PhotoStore,
  cleanup: PhotoCleanupQueue,
  ownsSession: () => boolean,
) {
  for (const [key, job] of cleanup.entries()) {
    if (!ownsSession()) return;
    try {
      const paths = new Set(job.paths);
      if (job.sweep) {
        for (const path of await retiredPaths(store, job.sweep))
          paths.add(path);
      }
      if (!ownsSession()) return;
      if (paths.size) await store.remove([...paths]);
      cleanup.complete(key);
    } catch {
      // Keep the same job for the next save.
    }
  }
}

/**
 * A photo update uses an immutable upload stamped with the server's current
 * revision. A successful PATCH identifies the displaced object and advances
 * the revision. Cleanup uses only server-confirmed snapshots and known
 * refusals. The optimistic account cache provides no deletion authority.
 */
export async function saveProfileWithPhoto({
  fields,
  photo,
  store,
  save,
  readPhoto,
  cleanup,
  ownsSession,
}: {
  fields: Omit<ProfileUpdate, "avatar_url">;
  photo: PhotoChange;
  store: PhotoStore;
  save: (updates: ProfileUpdate) => Promise<ProfileUpdateResult>;
  /** A fresh, owner-bound read from the server. */
  readPhoto: () => Promise<SavedPhoto>;
  cleanup: PhotoCleanupQueue;
  ownsSession: () => boolean;
}): Promise<void> {
  let uploaded: StoredPhoto | undefined;
  let initialRevision: number | undefined;
  try {
    if (!ownsSession()) throw sessionChanged();
    if (photo.kind === "replace") {
      const state = await readPhoto();
      if (!ownsSession()) throw sessionChanged();
      initialRevision = state.avatar_revision;
      uploaded = await store.upload(photo.file, initialRevision);
    }
    if (!ownsSession()) throw sessionChanged();

    if (photo.kind === "keep") {
      if (Object.keys(fields).length) await save(fields);
    } else {
      const result = await save({
        ...fields,
        avatar_url: uploaded?.url ?? null,
      });
      const path = result.replaced_avatar_url
        ? store.pathOf(result.replaced_avatar_url)
        : null;
      cleanup.add({ paths: path ? [path] : [], sweep: savedPhoto(result) });
    }
  } catch (error) {
    if (
      uploaded &&
      ((error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500) ||
        (error instanceof DOMException && error.name === "AbortError"))
    ) {
      cleanup.add({ paths: [uploaded.path] });
    } else if (uploaded && ownsSession()) {
      // A lost response may have stored the upload. An advanced revision
      // makes older uploads safe to sweep, except the confirmed current photo.
      const confirmed = await readPhoto().catch(() => null);
      if (confirmed && confirmed.avatar_revision > (initialRevision ?? 0)) {
        cleanup.add({ paths: [], sweep: savedPhoto(confirmed) });
      }
    }
    throw error;
  } finally {
    await retryCleanup(store, cleanup, ownsSession);
  }
}

const storagePrefix = (userId: string) => `pheme.avatarCleanup.${userId}.`;
const cleanupChanged = new EventTarget();
// Keep failed localStorage writes usable for the rest of the current page session.
const volatile = new Map<string, CleanupJob>();

export function photoCleanupQueue(userId: string) {
  const prefix = storagePrefix(userId);
  const changed = () => cleanupChanged.dispatchEvent(new Event(prefix));
  return {
    add(job: CleanupJob) {
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(
        "-",
      );
      const key = prefix + id;
      try {
        window.localStorage.setItem(key, JSON.stringify(job));
      } catch {
        volatile.set(key, job);
      }
      changed();
    },
    entries(): Array<[string, CleanupJob]> {
      const entries = new Map(
        [...volatile].filter(([key]) => key.startsWith(prefix)),
      );
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (!key?.startsWith(prefix)) continue;
          const raw = window.localStorage.getItem(key);
          if (raw === null) continue;
          try {
            const job = JSON.parse(raw) as CleanupJob;
            if (!Array.isArray(job.paths)) continue;
            entries.set(key, {
              paths: job.paths.filter(
                (path) =>
                  typeof path === "string" && path.startsWith(`${userId}/`),
              ),
              sweep: job.sweep,
            });
          } catch {
            // A malformed record cannot prevent retries of other files.
          }
        }
      } catch {
        // The in-memory jobs remain usable.
      }
      return [...entries];
    },
    complete(key: string) {
      volatile.delete(key);
      try {
        window.localStorage.removeItem(key);
      } catch {
        // The same immutable job can be attempted again.
      }
      changed();
    },
    subscribe(listener: () => void) {
      const otherTab = (event: StorageEvent) => {
        if (event.key === null || event.key.startsWith(prefix)) listener();
      };
      cleanupChanged.addEventListener(prefix, listener);
      window.addEventListener("storage", otherTab);
      return () => {
        cleanupChanged.removeEventListener(prefix, listener);
        window.removeEventListener("storage", otherTab);
      };
    },
  };
}
