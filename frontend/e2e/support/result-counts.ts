import { writeFileSync } from "node:fs";
import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter";

export default class ResultCounts implements Reporter {
  private suite!: Suite;

  printsToStdio() {
    return false;
  }

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  onEnd() {
    const file = process.env.E2E_RESULTS_FILE;
    if (!file) return;
    let passed = 0;
    let skipped = 0;
    for (const test of this.suite.allTests()) {
      const outcome = test.outcome();
      if (outcome === "expected" || outcome === "flaky") passed++;
      if (outcome === "skipped") skipped++;
    }
    writeFileSync(file, JSON.stringify({ passed, skipped }));
  }
}
