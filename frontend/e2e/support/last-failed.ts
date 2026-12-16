import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

// Playwright reads the selection before clearing output, then writes its
// final result after teardown. Keep both operations private to this run.
export function seedLastFailed(root: string, port: string, id: string) {
  if (!existsSync(root)) return;
  const prior = readdirSync(root)
    .filter((name) => name.startsWith(`${port}-`) && name !== id)
    .map((name) => ({
      started: statSync(path.join(root, name, ".worker-started"), {
        throwIfNoEntry: false,
      })?.mtimeMs,
      file: path.join(root, name, ".last-run.json"),
    }))
    .filter(({ started }) => started !== undefined)
    .sort((a, b) => (b.started ?? 0) - (a.started ?? 0));
  for (const { file } of prior) {
    let selection: string;
    try {
      selection = readFileSync(file, "utf8");
      if (!Array.isArray(JSON.parse(selection).failedTests)) continue;
    } catch (error) {
      // A previous reporter may still be building its report or writing JSON.
      if (
        error instanceof SyntaxError ||
        (error as NodeJS.ErrnoException).code === "ENOENT"
      )
        continue;
      throw error;
    }
    const dir = path.join(root, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, ".last-run.json"), selection);
    return;
  }
}
