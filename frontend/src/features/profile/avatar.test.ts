import { beforeEach, describe, expect, it, vi } from "vitest";

const bucket = vi.hoisted(() => ({
  upload: vi.fn(),
  list: vi.fn(),
  remove: vi.fn(),
  // As storage-js builds it: the URL-encoded path under the bucket.
  getPublicUrl: vi.fn((path: string) => ({
    data: { publicUrl: encodeURI(`https://cdn.test/avatars/${path}`) },
  })),
}));
const from = vi.hoisted(() => vi.fn(() => bucket));

vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from } } }));

import { avatarStore } from "@/lib/api";

const USER = "10000000-0000-0000-0000-000000000002";

function image(name: string) {
  return new File(["png"], name, { type: "image/png" });
}

describe("avatarStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bucket.upload.mockResolvedValue({ data: {}, error: null });
    bucket.remove.mockResolvedValue({ data: [], error: null });
  });

  it("finds the file a saved photo URL names, only in the user's own folder", () => {
    const store = avatarStore(USER);
    const folder = `https://cdn.test/avatars/${USER}`;

    expect(store.pathOf(`${folder}/avatar-0a1b.jpg`)).toBe(
      `${USER}/avatar-0a1b.jpg`,
    );
    // The fixed name photos had before revisioned uploads.
    expect(store.pathOf(`${folder}/avatar.png`)).toBe(`${USER}/avatar.png`);
    expect(store.pathOf(`${folder}/avatar-0a1b.my%20photo`)).toBe(
      `${USER}/avatar-0a1b.my photo`,
    );
    expect(from).toHaveBeenCalledWith("avatars");
    for (const other of [
      "https://cdn.test/avatars/someone-else/avatar-0a1b.png",
      `${folder}/nested/avatar.png`,
      `${folder}/`,
      `${folder}/%E0%A4%A`,
      "https://lh3.googleusercontent.com/a/photo",
    ]) {
      expect(store.pathOf(other), other).toBeNull();
    }
  });

  it("uploads each photo to a new path and never over an existing file", async () => {
    const store = avatarStore(USER);

    const first = await store.upload(image("me.png"), 3);
    const second = await store.upload(image("me.png"), 3);

    expect(first.path).toMatch(
      new RegExp(`^${USER}/avatar-v3-[0-9a-f]{16}\\.png$`),
    );
    expect(second.path).not.toBe(first.path);
    expect(first.url).toBe(`https://cdn.test/avatars/${first.path}`);
    expect(bucket.upload).toHaveBeenCalledWith(first.path, expect.any(File), {
      upsert: false,
    });
  });

  it("refuses a file that is not an image before uploading", async () => {
    await expect(
      avatarStore(USER).upload(
        new File(["x"], "a.txt", { type: "text/plain" }),
        0,
      ),
    ).rejects.toThrow("Please select an image file.");
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it("deletes the given files and nothing when given none", async () => {
    const store = avatarStore(USER);

    await store.remove([`${USER}/avatar.png`, `${USER}/avatar-0a1b.jpg`]);
    await store.remove([]);

    expect(bucket.remove).toHaveBeenCalledTimes(1);
    expect(bucket.remove).toHaveBeenCalledWith([
      `${USER}/avatar.png`,
      `${USER}/avatar-0a1b.jpg`,
    ]);
  });

  it("surfaces storage errors", async () => {
    const failure = new Error("permission denied");
    bucket.remove.mockResolvedValue({ data: null, error: failure });
    bucket.upload.mockResolvedValue({ data: null, error: failure });

    await expect(avatarStore(USER).remove([`${USER}/a.png`])).rejects.toBe(
      failure,
    );
    await expect(avatarStore(USER).upload(image("me.png"), 0)).rejects.toBe(
      failure,
    );
  });
});
