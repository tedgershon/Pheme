import { Button } from "@/components/ui/button";
import { fullTimestamp } from "@/lib/admin-dashboard";

export function DashboardRefreshError({
  label,
  generatedAt,
  onRetry,
}: {
  label: string;
  generatedAt: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">
        Couldn&apos;t refresh {label}. Last updated{" "}
        <time dateTime={generatedAt}>{fullTimestamp(generatedAt)}</time>.
      </p>
      <Button size="sm" variant="outline" onClick={() => onRetry()}>
        Retry
      </Button>
    </div>
  );
}
