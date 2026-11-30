import { Badge } from "@/components/ui/badge";
import { marketTopics } from "@/lib/constants";

export function MarketTopicBadges({ categories }: { categories: string[] }) {
  const topics = marketTopics(categories);
  if (!topics.length) return null;
  return (
    <span className="inline-flex min-w-0 flex-wrap gap-1">
      {topics.map((topic) => (
        <Badge key={topic} variant="outline">
          {topic}
        </Badge>
      ))}
    </span>
  );
}
