import { type ChangeEvent, useId } from "react";
import {
  DISPLAY_NAME_MAX_LENGTH,
  filterDisplayNameInput,
  filterUsernameInput,
  normalizeUsername,
  USERNAME_MAX_LENGTH,
} from "@/lib/username";
import { cn } from "@/lib/utils";

export const MAX_DISPLAY_NAME_LENGTH = DISPLAY_NAME_MAX_LENGTH;

/**
 * Keeps only what `filter` allows of the field's new text, which also caps its
 * length: no `maxLength`, so a long paste is filtered before it is cut to the
 * limit rather than after. When characters are dropped, the filtered text and
 * caret are written to the field here, so the caret stays where the user was
 * typing: React then finds the field already matching its value and leaves it,
 * whether or not the value changed.
 */
function filteredChange(
  filter: (value: string) => string,
  onChange: (value: string) => void,
) {
  return (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const raw = input.value;
    const next = filter(raw);
    if (next !== raw) {
      const before = raw.slice(0, input.selectionStart ?? raw.length);
      const caret = Math.min(filter(before).length, next.length);
      input.value = next;
      input.setSelectionRange(caret, caret);
    }
    onChange(next);
  };
}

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
  const filtered = filteredChange(filterUsernameInput, onChange);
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
          disabled={disabled}
          value={value}
          // Usernames are stored in lowercase letters and digits: capitals are
          // lowered as the user types and anything else is not entered.
          onChange={filtered}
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
 * The optional display name, with its counter and any field error; blank
 * shows the username instead, so the username is the placeholder.
 */
export function DisplayNameField({
  value,
  onChange,
  username,
  error = null,
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  username: string;
  error?: string | null;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const counterId = `${id}-counter`;
  const filtered = filteredChange(filterDisplayNameInput, onChange);
  const describedBy = [error && errorId, counterId].filter(Boolean).join(" ");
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
          // Characters the API would refuse are not entered.
          onChange={filtered}
          placeholder={normalizeUsername(username)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={inputClass}
        />
        <CharacterCounter
          id={counterId}
          length={value.length}
          max={MAX_DISPLAY_NAME_LENGTH}
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
