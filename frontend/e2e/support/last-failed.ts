import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/** The value of a `--name <value>` or `--name=<value>` option, as commander reads it. */
export function cliOption(argv: string[], name: string): string | undefined {
  for (const [index, arg] of argv.entries()) {
    if (arg === "--") return undefined;
    if (arg === name) return argv[index + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

function within(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * Playwright empties the --output directory before this run can claim the
 * stack, even when another run holds it. Refuse a directory that is, holds or
 * sits inside the shared results directory.
 */
export function rejectSharedOutput(argv: string[], resultsDir: string) {
  const value = cliOption(argv, "--output");
  if (value === undefined) return;
  const output = path.resolve(value);
  if (!within(output, resultsDir) && !within(resultsDir, output)) return;
  throw new Error(
    `--output ${value} would let Playwright empty ${resultsDir}, which keeps other runs' traces and --last-failed selections, before this run claims the local stack. ` +
      "Each run already writes to its own test-results/<port>-<run-id>/ directory. Omit --output, or choose a directory outside test-results/; Playwright empties it when the run starts.",
  );
}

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
