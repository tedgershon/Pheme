// Profile photo saves that overlap a rejected save, a retry and another tab's
// save (#228, #65). A fake server holds the stored profile and the user's
// avatars folder; each tab has its own QueryClient running the real profile
// save mutation. Every step checks the stored profile, the stored files and
// the tab's cached account.

import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import {
  type PhotoChange,
  type PhotoStore,
  saveProfileWithPhoto,
} from "../profile-photo";
import { queryKeys } from "../query/keys";
import { updateProfileOptions } from "../query/mutations/auth";
import { GUEST_USER } from "../SessionProvider";
import type { ProfileSaveResult, UserProfile } from "../types";

const api = vi.hoisted(() => ({ updateProfile: vi.fn() }));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  updateProfile: api.updateProfile,
}));

afterEach(() => vi.clearAllMocks());

const USER = "member";
/** A photo stored before #228, under the fixed name. */
const OLD = `${USER}/avatar.png`;
const url = (path: string) => `https://cdn.test/avatars/${path}`;
const png = () => new File(["png"], "me.png", { type: "image/png" });
const replace = (): PhotoChange => ({ kind: "replace", file: png() });
const remove: PhotoChange = { kind: "remove" };
const keep: PhotoChange = { kind: "keep" };

const ACCOUNT: UserProfile = {
  ...GUEST_USER,
  id: USER,
  username: "member",
  avatar_url: url(OLD),
};

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** The stored profile and avatars folder, and a gate for each PATCH. */
function photoServer() {
  const profile: UserProfile = { ...ACCOUNT };
  const files = new Map<string, File>([[OLD, png()]]);
  const gates: Promise<void>[] = [];
  let uploads = 0;
  let failRemoves = 0;

  api.updateProfile.mockImplementation(
    async (body: Partial<ProfileSaveResult>) => {
      await gates.shift();
      if (body.username === "taken") {
        throw new ApiError(
          409,
          JSON.stringify({
            detail: {
              code: "USERNAME_TAKEN",
              message: "That username is taken.",
            },
          }),
        );
      }
      Object.assign(profile, body);
      const { tartan_coin_balance: _b, claimed_today: _c, ...stored } = profile;
      return stored;
    },
  );

  const store: PhotoStore = {
    async list() {
      return [...files.keys()].map((path) => ({ path, url: url(path) }));
    },
    async upload(file) {
      uploads += 1;
      const path = `${USER}/avatar-${uploads}.png`;
      if (files.has(path)) throw new Error("The resource already exists");
      files.set(path, file);
      return { path, url: url(path) };
    },
    async remove(paths) {
      if (failRemoves > 0) {
        failRemoves -= 1;
        throw new Error("Storage is unavailable");
      }
      for (const path of paths) files.delete(path);
    },
  };

  return {
    profile,
    files,
    store,
    paths: () => [...files.keys()].sort(),
    /** Stored files other than the photo the account started with. */
    uploads: () => [...files.keys()].filter((path) => path !== OLD),
    /** Holds the next PATCH until the returned release is called. */
    holdNextSave() {
      const gate = deferred();
      gates.push(gate.promise);
      return gate.resolve;
    },
    failNextRemove() {
      failRemoves += 1;
    },
  };
}

type Server = ReturnType<typeof photoServer>;

/** A browser tab with the account cached, saving through the real mutation. */
function tab(server: Server) {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.me, { ...server.profile });
  return {
    shown: () => qc.getQueryData<UserProfile>(queryKeys.me)?.avatar_url,
    save: (
      photo: PhotoChange,
      fields: { username?: string } = {},
      leftover: string[] = [],
    ) =>
      saveProfileWithPhoto({
        fields,
        photo,
        leftover,
        store: server.store,
        save: (updates) =>
          new MutationObserver(qc, updateProfileOptions(qc)).mutate(updates),
      }),
  };
}

const TAKEN = { username: "taken" };

describe("a rejected photo save and its retry", () => {
  it("a rejected replacement leaves the saved photo, its file and the cache; the retry replaces it", async () => {
    const server = photoServer();
    const editor = tab(server);
    const oldFile = server.files.get(OLD);

    await expect(editor.save(replace(), TAKEN)).rejects.toThrow(
      "That username is taken.",
    );

    expect(server.profile.avatar_url).toBe(url(OLD));
    // The upload went to a new path and was deleted; the old file is untouched.
    expect(server.paths()).toEqual([OLD]);
    expect(server.files.get(OLD)).toBe(oldFile);
    expect(editor.shown()).toBe(url(OLD));

    const retry = await editor.save(replace());

    const [stored] = server.paths();
    expect(server.paths()).toEqual([stored]);
    expect(stored).not.toBe(OLD);
    expect(server.profile.avatar_url).toBe(url(stored));
    expect(editor.shown()).toBe(url(stored));
    expect(retry.leftover).toEqual([]);
  });

  it("a rejected removal deletes nothing, so the saved photo still loads; the retry removes it", async () => {
    const server = photoServer();
    const editor = tab(server);

    await expect(editor.save(remove, TAKEN)).rejects.toThrow(
      "That username is taken.",
    );

    expect(server.profile.avatar_url).toBe(url(OLD));
    expect(server.paths()).toEqual([OLD]);
    expect(editor.shown()).toBe(url(OLD));

    await editor.save(remove);

    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([]);
    expect(editor.shown()).toBeNull();
  });

  it("a save in another tab between a rejected removal and its retries keeps its photo until a retry succeeds", async () => {
    const server = photoServer();
    const first = tab(server);
    const other = tab(server);

    await expect(first.save(remove, TAKEN)).rejects.toThrow();
    await other.save(replace());
    const [newer] = server.paths();
    expect(newer).not.toBe(OLD);
    expect(server.profile.avatar_url).toBe(url(newer));

    // Still rejected: the newer save's photo stays stored and saved.
    await expect(first.save(remove, TAKEN)).rejects.toThrow();
    expect(server.paths()).toEqual([newer]);
    expect(server.profile.avatar_url).toBe(url(newer));

    // The successful retry is now the latest save, so it removes that photo.
    await first.save(remove);
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([]);
    expect(first.shown()).toBeNull();
    expect(other.shown()).toBe(url(newer));
  });
});

describe("saves that overlap", () => {
  it("never delete the photo of a save that finishes later", async () => {
    const server = photoServer();
    const releaseRemoval = server.holdNextSave();
    const removing = tab(server).save(remove);
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    const releaseUpload = server.holdNextSave();
    const replacing = tab(server).save(replace());
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));
    const [uploaded] = server.uploads();

    releaseRemoval();
    await removing;
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([uploaded]);

    releaseUpload();
    await replacing;
    expect(server.profile.avatar_url).toBe(url(uploaded));
    expect(server.paths()).toEqual([uploaded]);
  });

  it("leave a file uploaded after they started to the next photo save", async () => {
    const server = photoServer();
    const releaseRemoval = server.holdNextSave();
    const removing = tab(server).save(remove);
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    await tab(server).save(replace());
    const [uploaded] = server.paths();

    releaseRemoval();
    await removing;
    // The removal saved last; it did not know the other upload, which no
    // profile names now.
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([uploaded]);

    await tab(server).save(replace());
    const [latest] = server.paths();
    expect(server.paths()).toEqual([latest]);
    expect(server.profile.avatar_url).toBe(url(latest));
  });
});

describe("a save that may or may not have been stored", () => {
  it("keeps its upload when no answer came, and the next photo save deletes it", async () => {
    const server = photoServer();
    const editor = tab(server);
    api.updateProfile.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(editor.save(replace())).rejects.toThrow("Failed to fetch");

    expect(server.profile.avatar_url).toBe(url(OLD));
    const [unanswered] = server.uploads();
    expect(server.paths()).toEqual([unanswered, OLD].sort());
    expect(editor.shown()).toBe(url(OLD));

    await editor.save(replace());
    const [latest] = server.paths();
    expect(server.paths()).toEqual([latest]);
    expect(server.profile.avatar_url).toBe(url(latest));
  });

  it("reports files it could not delete, and the next save deletes them", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.failNextRemove();

    const saved = await editor.save(replace());

    const stored = server.profile.avatar_url;
    expect(stored).not.toBe(url(OLD));
    expect(saved.leftover).toEqual([OLD]);
    expect(server.paths()).toHaveLength(2);

    // Save Changes with nothing else to save retries the deletion.
    const retried = await editor.save(keep, {}, saved.leftover);
    expect(retried.leftover).toEqual([]);
    expect(server.paths().map(url)).toEqual([stored]);
    expect(server.profile.avatar_url).toBe(stored);
    expect(api.updateProfile).toHaveBeenCalledTimes(1);
  });
});
