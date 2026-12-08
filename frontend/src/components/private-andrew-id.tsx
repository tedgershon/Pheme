import { useId } from "react";
import { VisibilityPill } from "@/components/visibility-pill";
import { cn } from "@/lib/utils";

function PrivatePill({ id }: { id: string }) {
  return (
    <VisibilityPill
      id={id}
      visibility="private"
      label={
        <>
          Private
          <span className="sr-only">: other members can't see it</span>
        </>
      }
    />
  );
}

/**
 * The owner's read-only Andrew ID, marked Private. Other members see only the
 * display name (#160).
 */
export function PrivateAndrewId({
  andrewId,
  variant = "inline",
  className,
}: {
  andrewId: string;
  /** "inline" for the profile overview, "field" for the profile editor. */
  variant?: "inline" | "field";
  className?: string;
}) {
  const id = useId();
  const privacyId = `${id}-privacy`;

  if (variant === "field") {
    const inputId = `${id}-input`;
    return (
      <div className={cn("space-y-2", className)}>
        <div className="flex items-center gap-2">
          <label htmlFor={inputId} className="text-sm font-medium">
            Andrew ID
          </label>
          <PrivatePill id={privacyId} />
        </div>
        <input
          id={inputId}
          type="text"
          readOnly
          value={andrewId}
          aria-describedby={privacyId}
          className="w-full rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        />
      </div>
    );
  }

  // A description list ties the label to the value for screen readers.
  return (
    <dl
      className={cn(
        "flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground",
        className,
      )}
    >
      <dt>
        Andrew ID<span aria-hidden="true"> ·</span>
      </dt>
      <dd className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="text-foreground">{andrewId}</span>
        <PrivatePill id={privacyId} />
      </dd>
    </dl>
  );
}
