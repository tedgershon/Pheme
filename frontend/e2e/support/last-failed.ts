import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/** The value of a `--name <value>` or `--name=<value>` option, as commander reads it. */
function cliOption(argv: string[], name: string): string | undefined {
  let value: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") break;
    // Commander uses the final occurrence of a repeated option.
    if (arg === name) value = argv[++index];
    else if (arg.startsWith(`${name}=`)) value = arg.slice(name.length + 1);
  }
  return value;
}

// Resolve junctions and symlinks even if the run directory is new.
function canonical(value: string): string {
  const target = path.resolve(value);
  let parent = target;
  while (!existsSync(parent) && path.dirname(parent) !== parent)
    parent = path.dirname(parent);
  return path.resolve(
    realpathSync.native(parent),
    path.relative(parent, target),
  );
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
export function rejectSharedOutput(argv: string[], protectedDirs: string[]) {
  const output = cliOption(argv, "--output");
  const lastRun =
    cliOption(argv, "--last-failed-file") ??
    process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE;
  for (const [option, value] of [
    ["--output", output],
    ["--last-failed-file", lastRun],
  ]) {
    if (value === undefined) continue;
    const target = canonical(value);
    for (const dir of protectedDirs) {
      const root = canonical(dir);
      if (within(root, target) || within(target, root))
        throw new Error(
          `${option} ${value} could overwrite another run's evidence in ${dir}. Omit the override or choose a private path outside test-results/ and the report directory.`,
        );
    }
  }
  return lastRun;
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
