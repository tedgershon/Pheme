"use client";

import { ChevronRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  guidelineNoteLine,
  MARKET_GUIDELINE_CATEGORIES,
  MARKET_GUIDELINES_PATH,
  PROFANITY_RULE,
} from "@/lib/market-guidelines";

interface GuidelinesReferenceProps {
  /** Characters still free in the note; a rule that would not fit is disabled. */
  remaining: number;
  onAdd: (line: string) => void;
}

/**
 * The published approval guidelines, for a reviewer writing a note. Each rule
 * can be added to the note in the same words the creator can read publicly.
 */
export function GuidelinesReference({
  remaining,
  onAdd,
}: GuidelinesReferenceProps) {
  const rules = [PROFANITY_RULE, ...MARKET_GUIDELINE_CATEGORIES];
  return (
    <details className="group rounded-md border border-border text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-3 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform group-open:rotate-90"
        />
        Approval guidelines
      </summary>
      <div className="space-y-3 border-t border-border px-3 py-3">
        <p className="text-xs text-muted-foreground">
          Add a rule to the note to quote the{" "}
          <a
            href={MARKET_GUIDELINES_PATH}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-0.5 rounded-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            public guidelines
            <ExternalLink aria-hidden="true" className="size-3" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>{" "}
          word for word.
        </p>
        <ul className="space-y-3">
          {rules.map((rule) => {
            const line = guidelineNoteLine(rule);
            return (
              <li
                key={rule.label}
                className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-0.5">
                  <p className="font-medium">{rule.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {rule.description}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  aria-label={`Add “${rule.label}” to note`}
                  disabled={line.length + 1 > remaining}
                  onClick={() => onAdd(line)}
                >
                  Add to note
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}
