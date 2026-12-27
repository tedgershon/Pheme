// Starts scripts/commands.py with the root .venv interpreter. npm scripts run
// under cmd.exe on Windows and sh elsewhere, so they cannot name that path
// themselves. Before .venv exists, setup runs with a Python 3.12 if one is
// installed, otherwise the newest 3.12+ interpreter found. doctor and
// docker:status run scripts/diagnostics.py, with or without .venv.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { constants } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const venvPython = (forWindows) =>
  path.join(root, ".venv", forWindows ? "Scripts/python.exe" : "bin/python");
const args = process.argv.slice(2);
const readOnly = args[0] === "doctor" || args[0] === "docker:status";
// The Windows Python install manager otherwise installs a version it is asked for.
if (readOnly) process.env.PYTHON_MANAGER_AUTOMATIC_INSTALL = "false";

function probe(command, prefix) {
  const result = spawnSync(
    command,
    [
      ...prefix,
      "-B",
      "-c",
      "import sys; print(sys.executable); print('%d.%d' % sys.version_info[:2])",
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0 || !result.stdout) return undefined;
  const [executable, version] = result.stdout.trim().split(/\r?\n/);
  const [major, minor] = version.split(".").map(Number);
  return major === 3 && minor >= 12 ? { executable, minor } : undefined;
}

function bootstrapPython() {
  const candidates = windows
    ? [
        ["py", ["-3.12"]],
        ["python3.12", []],
      ]
    : [["python3.12", []]];
  const uv = spawnSync("uv", ["python", "find", "3.12"], { encoding: "utf8" });
  if (uv.status === 0 && uv.stdout.trim()) candidates.push([uv.stdout.trim(), []]);
  candidates.push(
    ...(windows
      ? [
          ["python", []],
          ["py", ["-3"]],
        ]
      : [
          ["python3", []],
          ["python", []],
        ]),
  );
  let newest;
  for (const [command, prefix] of candidates) {
    const found = probe(command, prefix);
    if (found?.minor === 12) return found.executable;
    if (found && (!newest || found.minor > newest.minor)) newest = found;
  }
  return newest?.executable;
}

function interpreter() {
  if (readOnly) {
    const found =
      probe(venvPython(windows), [])?.executable ?? bootstrapPython();
    if (found) return found;
    console.error(
      "Python 3.12 or newer was not found, so nothing was checked. Install Python 3.12, then run npm run setup.",
    );
    process.exit(2);
  }
  if (existsSync(venvPython(windows))) return venvPython(windows);
  if (args[0] === "setup") {
    const found = bootstrapPython();
    if (found) return found;
    console.error(
      "Python 3.12 is needed to create .venv. Install it, or create .venv yourself as docs/LOCAL_DEVELOPMENT.md describes.",
    );
  } else if (existsSync(venvPython(!windows))) {
    console.error(
      "The root .venv was made on another platform. Windows and WSL need separate clones.",
    );
  } else {
    console.error("The root .venv is missing. Run npm run setup first.");
  }
  process.exit(1);
}

// -B: a read-only command writes no bytecode into the checkout.
const script = readOnly
  ? ["-B", path.join(root, "scripts", "diagnostics.py")]
  : [path.join(root, "scripts", "commands.py")];
const child = spawn(interpreter(), [...script, ...args], { stdio: "inherit" });
// The terminal delivers Ctrl+C to the Python process and its children too.
process.on("SIGINT", () => {});
if (!windows) {
  for (const signal of ["SIGTERM", "SIGHUP"])
    process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => {
  console.error(`Could not start Python: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  process.exit(code ?? 128 + (constants.signals[signal] ?? 0));
});
