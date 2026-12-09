import { Lock } from "lucide-react";
import { useId } from "react";
import { VisibilityPill } from "@/components/visibility-pill";
import { cn } from "@/lib/utils";

/**
 * The owner's username (public) and Andrew ID (private) on the profile
 * overview. A description list ties each label to its value for screen readers.
 */
export function IdentityList({
  username,
  andrewId,
  className,
}: {
  username: string;
  andrewId: string;
  className?: string;
}) {
  return (
    <dl className={cn("space-y-1 text-sm text-muted-foreground", className)}>
      {(
        [
          ["Username", username, "public"],
          ["Andrew ID", andrewId, "private"],
        ] as const
      ).map(([label, value, visibility]) => (
        <div
          key={label}
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
        >
          <dt>
            {label}
            <span aria-hidden="true"> ·</span>
          </dt>
          <dd className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="text-foreground">{value}</span>
            <VisibilityPill
              visibility={visibility}
              label={
                visibility === "private" ? (
                  <>
                    Private
                    <span className="sr-only">: hidden from other users</span>
                  </>
                ) : undefined
              }
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The owner's Andrew ID in the profile editor: readable but locked. The field
 * is disabled so it cannot take focus or a text cursor, and the lock marks it
 * Private for sighted users while screen readers hear the description (#160).
 */
export function AndrewIdField({ andrewId }: { andrewId: string }) {
  const id = useId();
  const inputId = `${id}-input`;
  const privacyId = `${id}-privacy`;
  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="text-sm font-medium">
        Andrew ID
      </label>
      <div className="relative">
        <input
          id={inputId}
          type="text"
          disabled
          readOnly
          aria-readonly="true"
          value={andrewId}
          aria-describedby={privacyId}
          className="w-full cursor-default rounded-lg border border-border bg-muted/50 py-2 pr-9 pl-3 text-sm text-muted-foreground opacity-100 outline-none select-none [-webkit-text-fill-color:currentColor]"
        />
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <span id={privacyId} className="sr-only">
          Private: hidden from other users
        </span>
      </div>
    </div>
  );
}
