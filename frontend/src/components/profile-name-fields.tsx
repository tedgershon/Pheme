import { useId } from "react";
import { normalizeUsername, USERNAME_MAX_LENGTH } from "@/lib/username";
import { cn } from "@/lib/utils";

export const MAX_DISPLAY_NAME_LENGTH = 32;

// Right padding leaves room for the character counter inside the field.
const inputClass =
  "w-full rounded-lg border border-border bg-background py-2 pr-16 pl-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:ring-2 focus:ring-primary/30 aria-invalid:border-destructive";

/** Characters left out of the field's limit, shown as "left/max" inside it. */
function CharacterCounter({
  id,
  length,
  max,
}: {
  id: string;
  length: number;
  max: number;
}) {
  return (
    <span
      id={id}
      className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground tabular-nums"
    >
      {Math.max(max - length, 0)}/{max}
      <span className="sr-only"> characters left</span>
    </span>
  );
}

/** The required public username, with its counter and any field error. */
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
  const counterId = `${id}-counter`;
  const describedBy = [error && errorId, hintId, counterId]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        Username
      </label>
      <div className="relative">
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
          aria-describedby={describedBy}
          className={inputClass}
        />
        <CharacterCounter
          id={counterId}
          length={value.length}
          max={USERNAME_MAX_LENGTH}
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p id={hintId} className="text-xs text-muted-foreground">
        Your username is visible to other users
      </p>
    </div>
  );
}

/**
 * The optional display name; blank shows the username instead, so the
 * username is the placeholder.
 */
export function DisplayNameField({
  value,
  onChange,
  username,
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  username: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const counterId = `${id}-counter`;
  return (
    <div className={cn("space-y-2", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        Display Name{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={normalizeUsername(username)}
          maxLength={MAX_DISPLAY_NAME_LENGTH}
          aria-describedby={counterId}
          className={inputClass}
        />
        <CharacterCounter
          id={counterId}
          length={value.length}
          max={MAX_DISPLAY_NAME_LENGTH}
        />
      </div>
    </div>
  );
}
