import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type updateProfile } from "@/lib/api";
import { resetAfterSessionChange } from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import { cacheWriteSession } from "@/lib/query/optimistic";
import { meQuery } from "@/lib/query/queries/auth";
import { GUEST_USER } from "@/lib/SessionProvider";
import type { UserProfile } from "@/lib/types";
import { updateProfileOptions } from "./mutations";
import {
  type PhotoChange,
  type PhotoStore,
  photoCleanupQueue,
  saveProfileWithPhoto,
} from "./profile-photo";

const api = vi.hoisted(() => ({ updateProfile: vi.fn(), getMe: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: null }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

beforeEach(() => {
  const data = new Map<string, string>();
  const localStorage = {
    get length() {
      return data.size;
    },
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    key: (i: number) => [...data.keys()][i] ?? null,
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const USER = "member";
const OLD = `${USER}/avatar.png`;
const FOLDER = "https://cdn.test/avatars/";
const url = (path: string) => FOLDER + path;
const png = () => new File(["png"], "me.png", { type: "image/png" });
const replace = (): PhotoChange => ({ kind: "replace", file: png() });
const remove: PhotoChange = { kind: "remove" };
const keep: PhotoChange = { kind: "keep" };
const taken = () =>
  new ApiError(409, '{"detail":{"code":"USERNAME_TAKEN","message":"Taken"}}');
const stale = () =>
  new ApiError(
    409,
    '{"detail":{"code":"AVATAR_CHANGED","message":"Photo changed"}}',
  );

function deferred() {
  let resolve = () => {};
  let reject = (_: Error) => {};
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function photoServer() {
  const profile: UserProfile = {
    ...GUEST_USER,
    id: USER,
    username: USER,
    avatar_url: url(OLD),
  };
  const files = new Set([OLD]);
  const gates: Promise<void>[] = [];
  let uploads = 0;
  let lostAnswer = false;
  api.getMe.mockImplementation(async () => ({ ...profile }));
  api.updateProfile.mockImplementation(
    async (body: Parameters<typeof updateProfile>[0]) => {
      await gates.shift();
      if (body.username === "taken") throw taken();
      const previous = profile.avatar_url;
      if ("avatar_url" in body) {
        const version = body.avatar_url?.match(/avatar-v(\d+)-/);
        if (version && Number(version[1]) !== profile.avatar_revision)
          throw stale();
        profile.avatar_revision += 1;
      }
      Object.assign(profile, body);
      if (lostAnswer) {
        lostAnswer = false;
        throw new TypeError("Failed to fetch");
      }
      return {
        ...profile,
        replaced_avatar_url: previous === profile.avatar_url ? null : previous,
      };
    },
  );
  const store = {
    pathOf: (value: string) =>
      value.startsWith(`${FOLDER}${USER}/`) ? value.slice(FOLDER.length) : null,
    list: vi.fn(async () => [...files]),
    upload: vi.fn(async (_file: File, revision: number) => {
      const path = `${USER}/avatar-v${revision}-${(++uploads).toString(16).padStart(16, "0")}.png`;
      files.add(path);
      return { path, url: url(path) };
    }),
    remove: vi.fn(async (paths: string[]) => {
      for (const path of paths) files.delete(path);
    }),
  } satisfies PhotoStore;
  return {
    profile,
    files,
    store,
    holdNextSave() {
      const gate = deferred();
      gates.push(gate.promise);
      return gate;
    },
    loseNextAnswer() {
      lostAnswer = true;
    },
  };
}

function tab(server: ReturnType<typeof photoServer>) {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.me, { ...server.profile });
  new QueryObserver(qc, { ...meQuery(), staleTime: Infinity }).subscribe(
    () => {},
  );
  const cleanup = photoCleanupQueue(USER);
  return {
    qc,
    cleanup,
    shown: () => qc.getQueryData<UserProfile>(queryKeys.me)?.avatar_url,
    save(photo: PhotoChange, fields: Parameters<typeof updateProfile>[0] = {}) {
      const ownsSession = cacheWriteSession(qc);
      return saveProfileWithPhoto({
        fields,
        photo,
        cleanup,
        ownsSession,
        store: server.store,
        readPhoto: () => api.getMe(),
        save: (updates) =>
          new MutationObserver(qc, updateProfileOptions(qc)).mutate(updates),
      });
    },
  };
}

describe("avatar saves", () => {
  it.each(["replace", "remove"] as const)(
    "a rejected %s preserves the profile and the file until retry",
    async (kind) => {
      const server = photoServer();
      const editor = tab(server);
      const photo = kind === "replace" ? replace() : remove;
      await expect(editor.save(photo, { username: "taken" })).rejects.toThrow(
        "Taken",
      );
      expect(editor.shown()).toBe(url(OLD));
      expect(server.profile.avatar_url).toBe(url(OLD));
      expect([...server.files]).toEqual([OLD]);

      await editor.save(photo);
      expect(editor.shown()).toBe(server.profile.avatar_url);
      expect([...server.files].map(url)).toEqual(
        kind === "replace" ? [server.profile.avatar_url] : [],
      );
    },
  );

  it("a removal fences a pending older upload, which can be retried with a fresh revision", async () => {
    const server = photoServer();
    const a = tab(server);
    const b = tab(server);
    const gate = server.holdNextSave();
    const saving = expect(a.save(replace())).rejects.toThrow("Photo changed");
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    await b.save(remove);
    expect(server.profile.avatar_url).toBeNull();
    expect([...server.files]).toEqual([]);

    gate.resolve();
    await saving;
    expect(a.shown()).toBeNull();
    await a.save(replace());
    expect(server.profile.avatar_revision).toBe(2);
    expect(a.shown()).toBe(server.profile.avatar_url);
    expect([...server.files].map(url)).toEqual([server.profile.avatar_url]);
  });

  it("a removal delayed behind a new replacement cleans up the photo it actually displaced", async () => {
    const server = photoServer();
    const a = tab(server);
    const gate = server.holdNextSave();
    const removing = a.save(remove);
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    await tab(server).save(replace());
    expect([...server.files].map(url)).toEqual([server.profile.avatar_url]);

    gate.resolve();
    await removing;
    expect(a.shown()).toBeNull();
    expect(server.profile.avatar_url).toBeNull();
    expect([...server.files]).toEqual([]);
  });

  it("rejects an older replacement without deleting the one that succeeded", async () => {
    const server = photoServer();
    const a = tab(server);
    const b = tab(server);
    const gate = server.holdNextSave();
    const replacing = expect(a.save(replace())).rejects.toThrow(
      "Photo changed",
    );
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    await b.save(replace());
    const winner = b.shown();

    gate.resolve();
    await replacing;
    expect(a.shown()).toBe(winner);
    expect(server.profile.avatar_url).toBe(winner);
    expect([...server.files].map(url)).toEqual([winner]);
  });

  it("keeps the current photo when a failed save overlaps a queued optimistic removal", async () => {
    const server = photoServer();
    const editor = tab(server);
    const gate = server.holdNextSave();
    const replacing = expect(editor.save(replace())).rejects.toThrow(
      "Failed to fetch",
    );
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    const removing = expect(
      editor.save(remove, { username: "taken" }),
    ).rejects.toThrow("Taken");
    await vi.waitFor(() => expect(editor.shown()).toBeNull());
    gate.reject(new TypeError("Failed to fetch"));
    await Promise.all([replacing, removing]);

    expect(server.profile.avatar_url).toBe(url(OLD));
    expect(editor.shown()).toBe(url(OLD));
    expect(server.files.has(OLD)).toBe(true);
  });

  it("uses a fresh server read to clean up after a committed save loses its answer", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.loseNextAnswer();
    await expect(editor.save(replace())).rejects.toThrow("Failed to fetch");
    expect(editor.shown()).toBe(server.profile.avatar_url);
    expect([...server.files].map(url)).toEqual([server.profile.avatar_url]);
  });

  it("cleans up abandoned uploads and all legacy extensions on successful removal", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.files.add(`${USER}/avatar.jpg`);
    api.updateProfile.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(editor.save(replace())).rejects.toThrow("Failed to fetch");
    expect(server.files.size).toBe(3);
    await editor.save(remove);

    expect(editor.shown()).toBeNull();
    expect([...server.files]).toEqual([]);
  });

  it("does not touch an upload made against the revision returned by an earlier save", async () => {
    const server = photoServer();
    const gate = deferred();
    server.store.list.mockImplementationOnce(async () => {
      await gate.promise;
      return [...server.files];
    });
    const removal = tab(server).save(remove);
    await vi.waitFor(() => expect(server.store.list).toHaveBeenCalled());
    const hold = server.holdNextSave();
    const editor = tab(server);
    const replacement = editor.save(replace());
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(2));
    const [newFile] = [...server.files].filter((file) => file !== OLD);

    gate.resolve();
    await removal;
    expect([...server.files]).toEqual([newFile]);
    hold.resolve();
    await replacement;
    expect(editor.shown()).toBe(url(newFile));
    expect([...server.files]).toEqual([newFile]);
  });

  it("keeps a failed cleanup across editors and allows retry without changing the profile", async () => {
    const server = photoServer();
    const a = tab(server);
    const b = tab(server);
    const gate = server.holdNextSave();
    const naming = b.save(keep, { display_name: "Changed" });
    await vi.waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    const unavailable = new Error("Storage unavailable");
    server.store.remove
      .mockRejectedValueOnce(unavailable)
      .mockRejectedValueOnce(unavailable);

    await a.save(remove);
    expect(a.cleanup.entries()).toHaveLength(1);
    gate.resolve();
    await naming;

    const reopened = tab(server);
    expect(reopened.cleanup.entries()).toHaveLength(1);
    expect([...server.files]).toEqual([OLD]);
    await reopened.save(keep);
    expect(reopened.cleanup.entries()).toHaveLength(0);
    expect([...server.files]).toEqual([]);
    expect(api.updateProfile).toHaveBeenCalledTimes(2);
  });

  it("records a refused upload whose deletion fails", async () => {
    const server = photoServer();
    const editor = tab(server);
    server.store.remove.mockRejectedValueOnce(new Error("Storage unavailable"));
    await expect(editor.save(replace(), { username: "taken" })).rejects.toThrow(
      "Taken",
    );
    expect(editor.cleanup.entries()).toHaveLength(1);
    expect(server.files.size).toBe(2);
    await editor.save(keep);
    expect(editor.cleanup.entries()).toHaveLength(0);
    expect([...server.files]).toEqual([OLD]);
  });

  it("never sends an old editor's PATCH after the upload finishes in a new session", async () => {
    const server = photoServer();
    const editor = tab(server);
    const gate = deferred();
    const upload = server.store.upload.getMockImplementation();
    if (!upload) throw new Error("Expected an upload implementation");
    server.store.upload.mockImplementationOnce(async (file, revision) => {
      const result = await upload(file, revision);
      await gate.promise;
      return result;
    });
    const saving = expect(
      editor.save(replace(), { display_name: "First" }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(server.store.upload).toHaveBeenCalled());
    api.getMe.mockResolvedValueOnce({
      ...server.profile,
      id: "next",
      display_name: "Second",
    });
    await resetAfterSessionChange(editor.qc);
    gate.resolve();
    await saving;

    expect(api.updateProfile).not.toHaveBeenCalled();
    expect(server.profile.avatar_url).toBe(url(OLD));
    expect(photoCleanupQueue(USER).entries()).toHaveLength(1);
    expect(photoCleanupQueue("next").entries()).toHaveLength(0);
    expect(server.store.remove).not.toHaveBeenCalled();
  });
});
