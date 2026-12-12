import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PageNumbers({
  label,
  page,
  count,
  onPage,
  busy = false,
  className,
}: {
  label: string;
  page: number;
  count: number;
  onPage: (page: number) => void;
  busy?: boolean;
  className?: string;
}) {
  if (count < 2) return null;
  return (
    <nav
      aria-label={label}
      // Room inside the scroll area for each button's raised edge and focus
      // ring, which it would otherwise clip, and never a vertical scrollbar.
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden px-1 pt-1 pb-1.5",
        className,
      )}
    >
      {Array.from({ length: count }, (_, index) => index + 1).map((number) => (
        <Button
          key={number}
          size="sm"
          variant={number === page + 1 ? "default" : "outline"}
          className="h-7 min-w-7 shrink-0 rounded-md px-1.5 text-xs tabular-nums"
          aria-label={`Page ${number}`}
          aria-current={number === page + 1 ? "page" : undefined}
          disabled={busy}
          focusableWhenDisabled
          onClick={() => onPage(number - 1)}
        >
          {number}
        </Button>
      ))}
    </nav>
  );
}
