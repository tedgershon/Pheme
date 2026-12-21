// Profile photo saves that overlap a rejected save, a retry and another tab's
// save (#228, #65). A fake server holds the stored profile and the user's
// avatars folder; like the API, each PATCH reports the photo it replaced.
// Each tab has its own QueryClient running the real profile save mutation,
// with the account observed as the session gate observes it. Every step
// checks the stored profile, the stored files and the tab's cached account.

import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import {
  type PhotoChange,
  type PhotoStore,
  saveProfileWithPhoto,
} from "../profile-photo";
import { queryKeys } from "../query/keys";
import { updateProfileOptions } from "../query/mutations/auth";
import { meQuery } from "../query/queries/auth";
import { GUEST_USER } from "../SessionProvider";
import type { ProfileUpdateResult, UserProfile } from "../types";

const api = vi.hoisted(() => ({ updateProfile: vi.fn(), getMe: vi.fn() }));
vi.mock("../supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  updateProfile: api.updateProfile,
  getMe: api.getMe,
}));

afterEach(() => vi.resetAllMocks());

const USER = "member";
/** A photo stored before #228, under the fixed name. */
const OLD = `${USER}/avatar.png`;
const FOLDER = `https://cdn.test/avatars/${USER}/`;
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

const taken = () =>
  new ApiError(
    409,
    JSON.stringify({
      detail: { code: "USERNAME_TAKEN", message: "That username is taken." },
    }),
  );

/** The stored profile and avatars folder, and a gate for each PATCH. */
function photoServer() {
  const profile: UserProfile = { ...ACCOUNT };
  const files = new Map<string, File>([[OLD, png()]]);
  const gates: Promise<void>[] = [];
  let uploads = 0;
  let failRemoves = 0;
  let loseAnswers = 0;

  api.getMe.mockImplementation(async () => ({ ...profile }));
  api.updateProfile.mockImplementation(
    async (body: Partial<UserProfile>): Promise<ProfileUpdateResult> => {
      await gates.shift();
      if (body.username === "taken") throw taken();
      // Read and written in one step, as the API's compare-and-set does.
      const previous = profile.avatar_url;
      Object.assign(profile, body);
      const changed = "avatar_url" in body && previous !== body.avatar_url;
      if (loseAnswers > 0) {
        loseAnswers -= 1;
        throw new TypeError("Failed to fetch");
      }
      const { tartan_coin_balance: _b, claimed_today: _c, ...stored } = profile;
      return { ...stored, replaced_avatar_url: changed ? previous : null };
    },
  );

  const store: PhotoStore = {
    pathOf: (photo) =>
      photo.startsWith(FOLDER) ? `${USER}/${photo.slice(FOLDER.length)}` : null,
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
    /** The next PATCH is stored, but its answer never arrives. */
    loseNextAnswer() {
      loseAnswers += 1;
    },
  };
}

type Server = ReturnType<typeof photoServer>;

/** A browser tab with the account cached, saving through the real mutation. */
function tab(server: Server) {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.me, { ...server.profile });
  new QueryObserver(qc, { ...meQuery(), staleTime: Infinity }).subscribe(
    () => {},
  );
  const shown = () => qc.getQueryData<UserProfile>(queryKeys.me)?.avatar_url;
  return {
    shown,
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
        savedPhoto: () => shown() ?? null,
      }),
  };
}

const TAKEN = { username: "taken" };

describe("a rejected photo save and its retry", () => {
  it("a rejected replacement leaves the saved photo, its file and the cache; the retry replaces it", async () => {
    const server = photoServer();
    const editor = tab(server);
    const oldFile = server.files.get(OLD);

    const refused = await editor.save(replace(), TAKEN);

    expect(refused).toMatchObject({ saved: false, leftover: [] });
    if (!refused.saved) expect(refused.error).toEqual(taken());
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
    expect(retry).toEqual({ saved: true, leftover: [] });
  });

  it("a rejected removal deletes nothing, so the saved photo still loads; the retry removes it", async () => {
    const server = photoServer();
    const editor = tab(server);

    expect((await editor.save(remove, TAKEN)).saved).toBe(false);

    expect(server.profile.avatar_url).toBe(url(OLD));
    expect(server.paths()).toEqual([OLD]);
    expect(editor.shown()).toBe(url(OLD));

    expect(await editor.save(remove)).toEqual({ saved: true, leftover: [] });

    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([]);
    expect(editor.shown()).toBeNull();
  });

  it("a save in another tab between a rejected removal and its retries keeps its photo until a retry succeeds", async () => {
    const server = photoServer();
    const first = tab(server);
    const other = tab(server);

    expect((await first.save(remove, TAKEN)).saved).toBe(false);
    await other.save(replace());
    const [newer] = server.paths();
    expect(newer).not.toBe(OLD);
    expect(server.profile.avatar_url).toBe(url(newer));

    // Still rejected: the newer save's photo stays stored and saved.
    expect((await first.save(remove, TAKEN)).saved).toBe(false);
    expect(server.paths()).toEqual([newer]);
    expect(server.profile.avatar_url).toBe(url(newer));

    // The successful retry replaced the newer photo, so it deletes it.
    await first.save(remove);
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([]);
    expect(first.shown()).toBeNull();
    expect(other.shown()).toBe(url(newer));
  });
});

describe("saves in two tabs that overlap", () => {
  it("a removal saved while another tab's replacement is on its way never deletes that tab's upload", async () => {
    const server = photoServer();
    const replacing = tab(server);
    const removing = tab(server);
    const release = server.holdNextSave();
    const replaced = replacing.save(replace());
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    const [uploaded] = server.uploads();

    await removing.save(remove);
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([uploaded]);

    release();
    expect(await replaced).toEqual({ saved: true, leftover: [] });
    // The replacement saved last: its photo is saved, stored and shown.
    expect(server.profile.avatar_url).toBe(url(uploaded));
    expect(server.paths()).toEqual([uploaded]);
    expect(replacing.shown()).toBe(url(uploaded));
  });

  it("a removal saved after another tab's replacement deletes that replacement's photo", async () => {
    const server = photoServer();
    const removing = tab(server);
    const replacing = tab(server);
    const release = server.holdNextSave();
    const removed = removing.save(remove);
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));

    await replacing.save(replace());
    const [uploaded] = server.uploads();
    expect(server.paths()).toEqual([uploaded]);

    release();
    expect(await removed).toEqual({ saved: true, leftover: [] });
    // The removal saved last: no photo is saved, and none stays public.
    expect(server.profile.avatar_url).toBeNull();
    expect(server.paths()).toEqual([]);
    expect(removing.shown()).toBeNull();
  });

  it("two replacements keep only the photo saved last", async () => {
    const server = photoServer();
    const first = tab(server);
    const second = tab(server);
    const release = server.holdNextSave();
    const replacingFirst = first.save(replace());
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    const [earlier] = server.uploads();

    await second.save(replace());
    const later = server.uploads().find((path) => path !== earlier);
    expect(server.paths()).toEqual([earlier, later].sort());

    release();
    await replacingFirst;
    expect(server.profile.avatar_url).toBe(url(earlier));
    expect(server.paths()).toEqual([earlier]);
  });
});

describe("a save that may or may not have been stored", () => {
  it("keeps its upload when no answer came and nothing was stored", async () => {
    const server = photoServer();
    const editor = tab(server);
    api.updateProfile.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    expect((await editor.save(replace())).saved).toBe(false);

    // The profile may have named it, so it stays. No profile names it, and
    // its random path was never published.
    expect(server.profile.avatar_url).toBe(url(OLD));
    const [unanswered] = server.uploads();
    expect(server.paths()).toEqual([unanswered, OLD].sort());
    expect(editor.shown()).toBe(url(OLD));

    await editor.save(replace());
    const latest = server.uploads().find((path) => path !== unanswered);
    expect(server.profile.avatar_url).toBe(url(latest ?? ""));
    expect(server.paths()).toEqual([unanswered, latest].sort());
  });

  it("deletes the photo it replaced when no answer came but the refetch shows the save stored", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.loseNextAnswer();

    expect((await editor.save(replace())).saved).toBe(false);

    const [stored] = server.uploads();
    expect(server.profile.avatar_url).toBe(url(stored));
    expect(editor.shown()).toBe(url(stored));
    expect(server.paths()).toEqual([stored]);
  });
});

describe("deletions that fail", () => {
  it("reports files it could not delete, and a save with nothing else to change deletes them", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.failNextRemove();

    const saved = await editor.save(replace());

    const stored = server.profile.avatar_url;
    expect(stored).not.toBe(url(OLD));
    expect(saved).toEqual({ saved: true, leftover: [OLD] });
    expect(server.paths()).toHaveLength(2);

    // Save Changes with nothing else to save retries the deletion.
    const retried = await editor.save(keep, {}, saved.leftover);
    expect(retried).toEqual({ saved: true, leftover: [] });
    expect(server.paths().map(url)).toEqual([stored]);
    expect(server.profile.avatar_url).toBe(stored);
    expect(api.updateProfile).toHaveBeenCalledTimes(1);
  });

  it("returns the upload of a rejected save that could not be deleted, for the next save", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.failNextRemove();

    const refused = await editor.save(replace(), TAKEN);

    const [upload] = server.uploads();
    expect(refused).toMatchObject({ saved: false, leftover: [upload] });
    expect(server.profile.avatar_url).toBe(url(OLD));

    const renamed = await editor.save(keep, { username: "renamed" }, [upload]);
    expect(renamed).toEqual({ saved: true, leftover: [] });
    expect(server.paths()).toEqual([OLD]);
  });
});
