import { useId } from "react";
import { USERNAME_MAX_LENGTH } from "@/lib/username";
import { cn } from "@/lib/utils";

export const MAX_DISPLAY_NAME_LENGTH = 32;

const inputClass =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30 aria-invalid:border-destructive";

/** The required public username, with its rule and any field error. */
export function UsernameField({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  disabled?: boolean;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        Username
      </label>
      <input
        id={id}
        type="text"
        required
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="username"
        maxLength={USERNAME_MAX_LENGTH}
        disabled={disabled}
        value={value}
        // Usernames are stored in lowercase; show that as the user types.
        onChange={(e) => onChange(e.target.value.toLowerCase())}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${errorId} ${hintId}` : hintId}
        className={inputClass}
      />
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p id={hintId} className="text-xs text-muted-foreground">
        Shown to other users. 3 to {USERNAME_MAX_LENGTH} letters or numbers,
        saved in lowercase.
      </p>
    </div>
  );
}

/** The optional display name; blank shows the username instead. */
export function DisplayNameField({
  value,
  onChange,
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn("space-y-2", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        Display Name{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <input
        id={id}
        type="text"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={MAX_DISPLAY_NAME_LENGTH}
        aria-describedby={hintId}
        className={inputClass}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        Up to {MAX_DISPLAY_NAME_LENGTH} characters. Leave it blank to show your
        username.
      </p>
    </div>
  );
}
