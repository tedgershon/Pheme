"use client";

import { type FormEvent, useState } from "react";
import { PhemeMark } from "@/components/pheme-logo";
import {
  DisplayNameField,
  UsernameField,
} from "@/components/profile-name-fields";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import { useCompleteProfileSetup } from "@/lib/query/mutations/auth";
import { useSession } from "@/lib/SessionProvider";
import type { UserProfile } from "@/lib/types";
import {
  isDisplayNameRuleMessage,
  isUsernameRuleMessage,
  normalizeDisplayName,
  normalizeUsername,
  usernameError,
} from "@/lib/username";

/**
 * First sign-in (#160): a new user confirms the suggested username, or picks
 * another, before using the app. The display name can stay blank. SessionGate
 * shows this in place of the requested page, so the user lands on that page
 * once the profile is saved, and sees this again if they leave before saving.
 */
export function UsernameSetup({ user }: { user: UserProfile }) {
  const { signOut } = useSession();
  const setup = useCompleteProfileSetup();
  const [username, setUsername] = useState(user.username);
  const [displayName, setDisplayName] = useState(user.display_name ?? "");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setDisplayNameError(null);
    const invalid = usernameError(username);
    setFieldError(invalid);
    if (invalid) return;
    try {
      await setup.mutateAsync({
        username: normalizeUsername(username),
        display_name: normalizeDisplayName(displayName),
      });
    } catch (err) {
      const { code, message } = parseApiError(
        err,
        "Could not save your username. Try again.",
      );
      // The form keeps what the user typed so they can adjust it. The API
      // reports one field at a time, the username first.
      if (code === "USERNAME_TAKEN" || isUsernameRuleMessage(message)) {
        setFieldError(message);
      } else if (isDisplayNameRuleMessage(message)) {
        setDisplayNameError(message);
      } else {
        setFormError(message);
      }
    }
  }

  return (
    <div className="mx-auto mt-4 max-w-md sm:mt-8">
      <div className="mb-4 text-center">
        <PhemeMark size={40} className="mx-auto" />
        <h1 className="mt-3 text-2xl font-bold">Choose your username</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Other users see your username, and your display name if you add one.
          Your Andrew ID is hidden from other users.
        </p>
      </div>
      <form
        noValidate
        onSubmit={handleSubmit}
        className="space-y-5 rounded-xl border border-border bg-card p-6"
      >
        <UsernameField
          value={username}
          onChange={(value) => {
            setUsername(value);
            setFieldError(null);
          }}
          error={fieldError}
          disabled={setup.isPending}
        />
        <DisplayNameField
          value={displayName}
          onChange={(value) => {
            setDisplayName(value);
            setDisplayNameError(null);
          }}
          username={username}
          error={displayNameError}
          disabled={setup.isPending}
        />
        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={setup.isPending}
        >
          {setup.isPending ? <Spinner /> : "Continue"}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          You can change both later in Profile.{" "}
          <button
            type="button"
            onClick={() => void signOut()}
            className="underline"
          >
            Sign out
          </button>
        </p>
      </form>
    </div>
  );
}
