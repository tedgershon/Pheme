import { Badge } from "@/components/ui/badge";
import { marketTopics } from "@/lib/constants";
import { cn } from "@/lib/utils";

/**
 * A market's topics as outline pills. Cards show the first `max` and a "+N"
 * dot for the rest; a market with no topic shows "All".
 */
export function MarketTopicBadges({
  categories,
  max,
  className,
}: {
  categories: string[];
  /** Pills before the "+N" overflow; all of them when omitted. */
  max?: number;
  className?: string;
}) {
  const topics = marketTopics(categories);
  const labels = topics.length ? topics : ["All"];
  const shown = max === undefined ? labels : labels.slice(0, max);
  const hidden = labels.length - shown.length;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 flex-wrap items-center gap-1.5",
        className,
      )}
    >
      {shown.map((topic) => (
        <Badge key={topic} variant="outline" className="font-medium">
          {topic}
        </Badge>
      ))}
      {hidden > 0 && (
        <span
          title={labels.slice(shown.length).join(", ")}
          className="flex size-6 items-center justify-center rounded-full bg-muted text-[11px] leading-4 text-muted-foreground"
        >
          +{hidden}
          <span className="sr-only">
            {" "}
            more: {labels.slice(shown.length).join(", ")}
          </span>
        </span>
      )}
    </span>
  );
}
