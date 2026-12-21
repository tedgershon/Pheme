import { beforeEach, describe, expect, it, vi } from "vitest";

const bucket = vi.hoisted(() => ({
  list: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn((path: string) => ({
    data: { publicUrl: `https://cdn.test/avatars/${path}` },
  })),
}));
const from = vi.hoisted(() => vi.fn(() => bucket));

vi.mock("../supabase", () => ({ supabase: { storage: { from } } }));

import { avatarStore } from "../api";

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

  it("lists the user's folder with each file's public URL", async () => {
    bucket.list.mockResolvedValue({
      data: [{ name: "avatar.png" }, { name: "avatar-0a1b.jpg" }],
      error: null,
    });

    await expect(avatarStore(USER).list()).resolves.toEqual([
      {
        path: `${USER}/avatar.png`,
        url: `https://cdn.test/avatars/${USER}/avatar.png`,
      },
      {
        path: `${USER}/avatar-0a1b.jpg`,
        url: `https://cdn.test/avatars/${USER}/avatar-0a1b.jpg`,
      },
    ]);
    expect(from).toHaveBeenCalledWith("avatars");
    expect(bucket.list).toHaveBeenCalledWith(USER);
  });

  it("uploads each photo to a new path and never over an existing file", async () => {
    const store = avatarStore(USER);

    const first = await store.upload(image("me.png"));
    const second = await store.upload(image("me.png"));

    expect(first.path).toMatch(
      new RegExp(`^${USER}/avatar-[0-9a-f]{16}\\.png$`),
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
    await expect(avatarStore(USER).upload(image("me.png"))).rejects.toBe(
      failure,
    );
  });
});
