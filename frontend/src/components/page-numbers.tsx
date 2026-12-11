import { Button } from "@/components/ui/button";

export function PageNumbers({
  label,
  page,
  count,
  onPage,
  busy = false,
}: {
  label: string;
  page: number;
  count: number;
  onPage: (page: number) => void;
  busy?: boolean;
}) {
  if (count < 2) return null;
  return (
    <nav
      aria-label={label}
      className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto"
    >
      {Array.from({ length: count }, (_, index) => index + 1).map((number) => (
        <Button
          key={number}
          size="sm"
          variant={number === page + 1 ? "default" : "outline"}
          className="min-w-8 shrink-0 tabular-nums"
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
