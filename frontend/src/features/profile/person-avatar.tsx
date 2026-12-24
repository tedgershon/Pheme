import Image from "next/image";
import { cn } from "@/lib/utils";

export function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

/** A round avatar: the uploaded photo, or initials on a muted fill. */
export function PersonAvatar({
  name,
  avatarUrl,
  size = 32,
  className,
  unoptimized,
}: {
  name: string;
  avatarUrl?: string | null;
  unoptimized?: boolean;
  size?: number;
  /** Ring and text styles, e.g. "border-[2.5px] border-gold text-lg font-bold". */
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {avatarUrl ? (
        <Image
          src={avatarUrl}
          unoptimized={unoptimized}
          alt=""
          width={size}
          height={size}
          sizes={`${size}px`}
          className="size-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{initialsOf(name)}</span>
      )}
    </span>
  );
}
