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
  /** Missing when an older API returns no username; the row is left out. */
  username?: string;
  andrewId: string;
  className?: string;
}) {
  const rows: [string, string, "public" | "private"][] = [];
  if (username) rows.push(["Username", username, "public"]);
  rows.push(["Andrew ID", andrewId, "private"]);
  return (
    <dl className={cn("space-y-1 text-sm text-muted-foreground", className)}>
      {rows.map(([label, value, visibility]) => (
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
 * The owner's Andrew ID in the profile editor: readable, read-only and marked
 * Private, with the lock inside the field (#160).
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
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          id={inputId}
          type="text"
          readOnly
          aria-readonly="true"
          value={andrewId}
          aria-describedby={privacyId}
          className="w-full cursor-default rounded-lg border border-border bg-muted/50 py-2 pr-20 pl-9 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        />
        <span
          id={privacyId}
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-semibold text-muted-foreground"
        >
          Private
          <span className="sr-only">: hidden from other users</span>
        </span>
      </div>
    </div>
  );
}
