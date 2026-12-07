"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PersonAvatar } from "@/components/person-avatar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  MAX_PROFILE_AVATAR_BYTES,
  parseApiError,
  removeAvatar,
  uploadAvatar,
} from "@/lib/api";
import { useUpdateProfile } from "@/lib/query/mutations/auth";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import { cn } from "@/lib/utils";

const MAX_DISPLAY_NAME_LENGTH = 32;

export default function EditProfilePage() {
  const { isDemo } = useSession();
  const { user } = useMe();
  const updateProfile = useUpdateProfile();

  const [displayName, setDisplayName] = useState(user.display_name);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(
    user.avatar_url,
  );
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (avatarPreview?.startsWith("blob:")) {
      return () => URL.revokeObjectURL(avatarPreview);
    }
  }, [avatarPreview]);

  if (isDemo) {
    return (
      <div className="py-12 text-center text-muted-foreground">
        Sign in to manage your profile.
      </div>
    );
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setMessage({ type: "error", text: "Please select an image file." });
      return;
    }
    if (file.size > MAX_PROFILE_AVATAR_BYTES) {
      setMessage({
        type: "error",
        text: "Profile photo is too large. Please upload an image under 5 MB.",
      });
      return;
    }

    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
    setRemovingAvatar(false);
    setMessage(null);
  }

  function handleRemovePhoto() {
    setAvatarFile(null);
    setAvatarPreview(null);
    // Only a saved photo needs deleting; discarding an unsaved pick is enough otherwise.
    setRemovingAvatar(user.avatar_url !== null);
    setMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSave() {
    const normalizedDisplayName = displayName.trim().replace(/\s+/g, " ");
    if (!normalizedDisplayName) {
      setMessage({ type: "error", text: "Display name must not be empty." });
      return;
    }
    if (normalizedDisplayName.length > MAX_DISPLAY_NAME_LENGTH) {
      setMessage({
        type: "error",
        text: `Display name is too long. Please keep it to ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`,
      });
      return;
    }

    setMessage(null);
    setSaving(true);

    try {
      let newAvatarUrl = user.avatar_url;

      // avatar upload still goes through supabase storage directly, not via
      // the API layer, so we call uploadAvatar first then patch the profile
      if (avatarFile) {
        newAvatarUrl = await uploadAvatar(user.id, avatarFile);
      } else if (removingAvatar) {
        // Delete the files first: if the profile update then fails, the photo
        // is still set and the user can retry, rather than leaving a public file.
        await removeAvatar(user.id);
        newAvatarUrl = null;
      }

      const updates: Record<string, string | null> = {};
      if (normalizedDisplayName !== user.display_name) {
        updates.display_name = normalizedDisplayName;
      }
      if (newAvatarUrl !== user.avatar_url) {
        updates.avatar_url = newAvatarUrl;
      }

      if (Object.keys(updates).length > 0) {
        await updateProfile.mutateAsync(updates);
      }

      setAvatarFile(null);
      setRemovingAvatar(false);
      setDisplayName(normalizedDisplayName);
      setMessage({ type: "success", text: "Profile updated!" });
    } catch (err) {
      console.error("Profile save error:", err);
      setMessage({
        type: "error",
        text: parseApiError(err, "Failed to update profile.").message,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[480px] space-y-6 pt-4 pb-10">
      <section className="space-y-1">
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Edit profile
        </h1>
        <p className="text-sm text-muted-foreground">
          Update your display name and profile photo
        </p>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Your Profile</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={saving}
              aria-label="Upload profile photo"
              className="group relative"
            >
              <PersonAvatar
                name={user.display_name}
                avatarUrl={avatarPreview}
                size={96}
                unoptimized
                className="border-2 text-2xl"
              />
              <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <Camera size={24} className="text-white" />
              </div>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
            />
            <p className="text-xs text-muted-foreground">
              Click to upload a photo
            </p>
            {avatarPreview && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                disabled={saving}
                className="text-xs font-medium text-destructive hover:underline disabled:opacity-50"
              >
                Remove photo
              </button>
            )}
            {removingAvatar && (
              <p className="text-xs text-muted-foreground">
                Your photo will be removed when you save.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="display-name" className="text-sm font-medium">
              Display Name
            </label>
            <input
              id="display-name"
              disabled={saving}
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={MAX_DISPLAY_NAME_LENGTH}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30"
            />
            <p className="text-xs text-muted-foreground">
              Up to {MAX_DISPLAY_NAME_LENGTH} characters.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Andrew ID</p>
            <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
              {user.andrew_id}
            </p>
          </div>

          {message && (
            <p
              role={message.type === "error" ? "alert" : "status"}
              className={`text-sm ${message.type === "success" ? "text-green-600" : "text-destructive"}`}
            >
              {message.text}
            </p>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={
              saving ||
              (!avatarFile &&
                !removingAvatar &&
                displayName.trim() === user.display_name)
            }
            data-slot="button"
            className={cn(buttonVariants({ size: "lg" }), "w-full")}
          >
            {saving ? (
              <span className="flex items-center justify-center gap-2">
                <Spinner className="size-4" />
                Saving...
              </span>
            ) : (
              "Save Changes"
            )}
          </button>
        </CardContent>
      </Card>
    </div>
  );
}
