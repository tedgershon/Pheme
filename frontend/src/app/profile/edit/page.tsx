"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Camera, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PersonAvatar } from "@/components/person-avatar";
import { AndrewIdField } from "@/components/profile-identity";
import {
  DisplayNameField,
  MAX_DISPLAY_NAME_LENGTH,
  UsernameField,
} from "@/components/profile-name-fields";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  avatarStore,
  MAX_PROFILE_AVATAR_BYTES,
  parseApiError,
} from "@/lib/api";
import {
  leftoverPhotos,
  type PhotoChange,
  saveProfileWithPhoto,
} from "@/lib/profile-photo";
import { primaryName } from "@/lib/public-name";
import { queryKeys } from "@/lib/query/keys";
import { useUpdateProfile } from "@/lib/query/mutations/auth";
import { useMe } from "@/lib/query/queries/auth";
import { useSession } from "@/lib/SessionProvider";
import type { UserProfile } from "@/lib/types";
import {
  DISPLAY_NAME_TOO_LONG,
  isDisplayNameRuleMessage,
  isUsernameRuleMessage,
  normalizeDisplayName,
  normalizeUsername,
  usernameError,
} from "@/lib/username";
import { cn } from "@/lib/utils";

export default function EditProfilePage() {
  const { isDemo } = useSession();
  const { user } = useMe();
  const qc = useQueryClient();
  const updateProfile = useUpdateProfile();

  const [username, setUsername] = useState(user.username);
  const [usernameFieldError, setUsernameFieldError] = useState<string | null>(
    null,
  );
  const [displayName, setDisplayName] = useState(user.display_name ?? "");
  const [displayNameFieldError, setDisplayNameFieldError] = useState<
    string | null
  >(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(
    user.avatar_url,
  );
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  // Photo files no profile names that could not be deleted yet; Save Changes
  // retries them, so it stays available while any remain.
  const [undeleted, setUndeleted] = useState<string[]>([]);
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

  // Files an earlier visit could not delete are kept in this browser.
  useEffect(() => {
    setUndeleted(leftoverPhotos.read(user.id));
  }, [user.id]);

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
    const invalidUsername = usernameError(username);
    setUsernameFieldError(invalidUsername);
    setDisplayNameFieldError(null);
    if (invalidUsername) {
      setMessage(null);
      return;
    }
    const normalizedUsername = normalizeUsername(username);
    const normalizedDisplayName = normalizeDisplayName(displayName);
    if (
      normalizedDisplayName &&
      normalizedDisplayName.length > MAX_DISPLAY_NAME_LENGTH
    ) {
      setDisplayNameFieldError(DISPLAY_NAME_TOO_LONG);
      setMessage(null);
      return;
    }

    setMessage(null);
    setSaving(true);

    try {
      const fields: { username?: string; display_name?: string | null } = {};
      if (normalizedUsername !== user.username) {
        fields.username = normalizedUsername;
      }
      if (normalizedDisplayName !== user.display_name) {
        fields.display_name = normalizedDisplayName;
      }
      const photo: PhotoChange = avatarFile
        ? { kind: "replace", file: avatarFile }
        : removingAvatar
          ? { kind: "remove" }
          : { kind: "keep" };

      // A rejected save leaves the saved photo and its file as they were.
      // Files from another tab's failed deletions are retried here too.
      const outcome = await saveProfileWithPhoto({
        fields,
        photo,
        leftover: [...new Set([...undeleted, ...leftoverPhotos.read(user.id)])],
        store: avatarStore(user.id),
        save: (updates) => updateProfile.mutateAsync(updates),
        savedPhoto: () =>
          qc.getQueryData<UserProfile>(queryKeys.me)?.avatar_url ?? null,
      });
      leftoverPhotos.write(user.id, outcome.leftover);
      setUndeleted(outcome.leftover);
      if (!outcome.saved) throw outcome.error;

      setAvatarFile(null);
      setRemovingAvatar(false);
      setUsername(normalizedUsername);
      setDisplayName(normalizedDisplayName ?? "");
      setMessage({ type: "success", text: "Profile updated!" });
    } catch (err) {
      console.error("Profile save error:", err);
      const { code, message } = parseApiError(err, "Failed to update profile.");
      // A taken or invalid username or display name is shown on its field;
      // both inputs stay. The API reports one field at a time, the username
      // first.
      if (code === "USERNAME_TAKEN" || isUsernameRuleMessage(message)) {
        setUsernameFieldError(message);
        setMessage(null);
      } else if (isDisplayNameRuleMessage(message)) {
        setDisplayNameFieldError(message);
        setMessage(null);
      } else {
        setMessage({ type: "error", text: message });
      }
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
          Update your username, display name and profile photo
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
                name={primaryName(user)}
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
                data-slot="button"
                // One step below the profile page's xs outline buttons.
                className={cn(
                  buttonVariants({ variant: "outline", size: "xs" }),
                  "h-5 px-1.5 text-[11px]",
                )}
              >
                <Trash2 aria-hidden="true" className="size-2.5" />
                Remove photo
              </button>
            )}
            {removingAvatar && (
              <p className="text-xs text-muted-foreground">
                Your photo will be removed when you save.
              </p>
            )}
          </div>

          <UsernameField
            value={username}
            onChange={(value) => {
              setUsername(value);
              setUsernameFieldError(null);
            }}
            error={usernameFieldError}
            disabled={saving}
          />

          <DisplayNameField
            value={displayName}
            onChange={(value) => {
              setDisplayName(value);
              setDisplayNameFieldError(null);
            }}
            username={username}
            error={displayNameFieldError}
            disabled={saving}
          />

          <AndrewIdField andrewId={user.andrew_id} />

          {message && (
            <p
              role={message.type === "error" ? "alert" : "status"}
              className={`text-sm ${message.type === "success" ? "text-green-600" : "text-destructive"}`}
            >
              {message.text}
            </p>
          )}

          {undeleted.length > 0 && (
            <output className="block text-sm text-destructive">
              A photo you no longer use could not be deleted. Select Save
              Changes to try again.
            </output>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={
              saving ||
              (!avatarFile &&
                !removingAvatar &&
                undeleted.length === 0 &&
                normalizeUsername(username) === user.username &&
                normalizeDisplayName(displayName) === user.display_name)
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
