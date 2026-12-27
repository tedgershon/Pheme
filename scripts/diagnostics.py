"""Report what this checkout can run and what is running, changing nothing.

  doctor         prerequisites, listed by the task that needs them
  docker:status  application settings, ports, local Supabase projects and claims

npm runs this through scripts/commands.mjs. Neither command pulls, installs,
starts, stops, claims, writes or resets anything. Exit status:

  0  nothing needs action
  1  doctor: a task is missing a prerequisite; docker:status: see "Needs action"
  2  the report is incomplete (no Docker for docker:status) or wrong usage
"""

import json
import os
import re
import shutil
import subprocess
import sys
from urllib.parse import urlsplit

import commands
import env_status
from app_env import BACKEND_ENV, FRONTEND_ENV, LOOPBACK_HOSTS, load_values
from commands import CommandError, stack_lock, verify_stack

ATTENTION = 1
INCOMPLETE = 2
API_PORT = commands.API_PORT
HARNESS_PORT = API_PORT + 10000
HARNESS = "pheme-migrations"
OLD_HARNESS = "pheme-issue36"
BACKEND_MODULES = ("fastapi", "uvicorn", "supabase", "pytest", "ruff")
RECOVERY = "docs/MIGRATIONS.md#reproducible-verification"
# Container names and owner labels hold paths, which name the OS account.
HOME_PATH = re.compile(r"(?i)(?:[a-z]:\\users\\|/mnt/[a-z]/users/|/users/|/home/)[^\\/\r\n]+")
TASKS = (
    ("Backend checks (Ruff, pytest)", ("venv", "backend")),
    ("Frontend checks (Biome, TypeScript, Vitest, build)", ("vitest_node", "pnpm", "frontend")),
    ("SQL verification (npm run test:db)", ("venv", "node", "cli", "docker")),
    ("Browser tests (npm run test:smoke, test:e2e, test:e2e:prod)",
     ("venv", "backend", "next_node", "pnpm", "frontend", "chromium", "cli", "docker")),
    ("Manual development (npm run dev:local)",
     ("venv", "backend", "next_node", "pnpm", "frontend", "cli", "docker")),
)


def shown(text):
    return HOME_PATH.sub("~", "".join(char for char in str(text) if char.isprintable()))


def probe(args, **kwargs):
    """A read-only command's output, or None when it cannot answer."""
    try:
        result = subprocess.run([str(arg) for arg in args], capture_output=True, text=True,
                                errors="replace", timeout=60, check=False, **kwargs)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def docker_problem():
    """Why the engine cannot be used. Docker's own message can name hosts and accounts."""
    if not shutil.which("docker"):
        return "the docker command is not installed"
    try:
        result = commands.docker("info", "--format", "{{.ServerVersion}}")
    except CommandError:
        return "docker did not answer"
    if result.returncode == 0 and result.stdout.strip():
        return None
    if "permission denied" in result.stderr.lower():
        return "this user may not use the Docker engine"
    return "the Docker engine is not answering"


def venv_python(windows):
    return commands.ROOT / ".venv" / ("Scripts/python.exe" if windows else "bin/python")


def check_venv():
    python = venv_python(commands.WINDOWS)
    if not python.exists():
        if venv_python(not commands.WINDOWS).exists():
            return "made on another platform", "Windows and WSL need separate clones."
        return "missing", "Run npm run setup."
    version = probe([python, "-I", "-B", "-c", "import sys; print(sys.version.split()[0])"])
    if not version:
        return "its interpreter does not run", "Move .venv aside, then run npm run setup."
    if tuple(int(part) for part in version.split(".")[:2]) < (3, 12):
        return f"Python {version}", "Move .venv aside, then run npm run setup with Python 3.12."
    return f"Python {version}" + ("" if version.startswith("3.12.") else " (CI uses 3.12)"), ""


def check_backend():
    missing = probe([venv_python(commands.WINDOWS), "-I", "-B", "-c",
                     "import importlib.util as u; "
                     f"print(' '.join(m for m in {BACKEND_MODULES} if not u.find_spec(m)))"])
    if missing is None:
        return "cannot be checked without a working .venv", "Run npm run setup."
    if missing:
        return f"missing {', '.join(missing.split())}", "Run npm run setup."
    return "installed", ""


def check_node():
    version = probe(["node", "--version"])
    match = re.fullmatch(r"v(\d+)\.(\d+)\.\d+", version or "")
    if not match:
        return "missing" if not version else "unrecognized version", dict.fromkeys(
            ("node", "next_node", "vitest_node"), "Node.js")
    major, minor = map(int, match.groups())
    missing = {}
    if (major, minor) < (20, 9):
        missing["next_node"] = "Node.js 20.9+ for Next.js"
    if not (major == 20 and minor >= 19 or major == 22 and minor >= 12 or major >= 24):
        missing["vitest_node"] = "Node.js ^20.19, ^22.12 or >=24 for Vite and Vitest"
    return version + ("" if major == 20 else " (CI uses 20)"), missing


def check_pnpm():
    runner = shutil.which("pnpm")
    # Corepack and pnpm would otherwise download the version a project asks for.
    env = dict(os.environ, COREPACK_ENABLE_NETWORK="0", npm_config_manage_package_manager_versions="false")
    version = probe([runner, "--version"], env=env, cwd=commands.ROOT) if runner else None
    if not version:
        return "missing", "Run npm install --global pnpm@9."
    return version + ("" if version.startswith("9.") else " (CI uses 9)"), ""


def check_cli():
    # The CLI itself is not run: even --version looks for updates and writes
    # supabase/.temp/cli-latest.
    pinned = commands.pinned_cli()
    package = commands.ROOT / "node_modules" / "supabase"
    try:
        installed = json.loads((package / "package.json").read_text(encoding="utf-8"))["version"]
    except (OSError, ValueError, KeyError, TypeError):
        installed = None
    if installed is None:
        return "not installed", "Run npm run setup."
    if not (package / "bin" / ("supabase.exe" if commands.WINDOWS else "supabase")).exists():
        return "its program for this platform is missing", "Run npm run setup."
    if installed != pinned:
        return f"{shown(installed)}, expected {pinned}", "Run npm run setup."
    return pinned, ""


def check_frontend():
    modules = commands.FRONTEND / "node_modules"
    if commands.PLAYWRIGHT.exists() and (modules / "next").exists():
        return "installed", ""
    return "missing", "Run npm run setup."


def check_chromium():
    listing = None
    if commands.PLAYWRIGHT.exists():
        listing = probe(["node", commands.PLAYWRIGHT, "install", "--dry-run", "chromium"], cwd=commands.FRONTEND)
    folders = []
    for block in re.split(r"\n\s*\n", (listing or "").replace("\r\n", "\n")):
        location = re.search(r"Install location:\s*(.+)", block)
        if location and "playwright chromium" in block:
            folders.append(location.group(1).strip())
    if not folders:
        return "cannot be checked without the frontend dependencies and Node.js", "Run npm run setup."
    if all(os.path.exists(os.path.join(folder, "INSTALLATION_COMPLETE")) for folder in folders):
        return "installed", ""
    return "missing", "Run npm run setup."


def check_docker():
    problem = docker_problem()
    if problem:
        return problem, "Start Docker Desktop or Docker Engine; in WSL, turn on Docker Desktop's integration."
    return "answering", ""


def doctor():
    checks = (
        ("venv", ".venv", check_venv),
        ("backend", "Backend dependencies", check_backend),
        ("pnpm", "pnpm", check_pnpm),
        ("frontend", "Frontend dependencies", check_frontend),
        ("chromium", "Playwright Chromium", check_chromium),
        ("cli", "Supabase CLI", check_cli),
        ("docker", "Docker", check_docker),
    )
    print("doctor: read only. Nothing is installed, started or changed.\n\nPrerequisites")
    print(f"  ok       Python: {sys.version.split()[0]}, running this report")
    version, missing = check_node()
    print(f"  {'BLOCKED' if missing else 'ok':<8} Node.js: {version}")
    if missing:
        print("           Install the latest Node.js 20 release (20.19 or newer).")
    for key, name, check in checks:
        found, fix = check()
        print(f"  {'MISSING' if fix else 'ok':<8} {name}: {found}")
        if fix:
            missing[key] = name
            print(f"           {fix}")
    print("\nTasks (documentation checks need only Git)")
    blocked = False
    for task, needs in TASKS:
        lacking = [missing[key] for key in needs if key in missing]
        blocked = blocked or bool(lacking)
        print(f"  {'blocked' if lacking else 'ready':<8} {task}" + (f": needs {', '.join(lacking)}" if lacking else ""))
    print("\nFor running projects, ports and application settings: npm run docker:status")
    return ATTENTION if blocked else 0


def local_port(url):
    parts = urlsplit(url)
    if (parts.hostname or "") not in LOOPBACK_HOSTS:
        return None
    return parts.port


def settings(actions):
    """Print what the files select; return the local API ports they name."""
    print("\nApplication settings (what the files select, not what is running)")
    try:
        lines, ok = env_status.report(commands.ROOT)
        urls = [load_values(commands.ROOT / BACKEND_ENV).get("supabase_url", ""),
                load_values(commands.ROOT / FRONTEND_ENV).get("next_public_supabase_url", "")]
        ports = {local_port(url) for url in urls if url} - {None}
    except (OSError, ValueError) as error:
        actions.append(f"The application settings could not be read ({type(error).__name__}). "
                       "Check backend/.env and frontend/.env.local.")
        print("  could not be read")
        return set()
    for line in lines:
        print(f"  {line}")
    if not ok and any(urls):
        actions.append("Fix the application settings above: python scripts/configure_local_env.py points both "
                       "files at the running pheme project (docs/LOCAL_DEVELOPMENT.md, Environment files).")
    project = os.environ.get("SUPABASE_PROJECT_ID")
    if project:
        print(f"  This shell sets SUPABASE_PROJECT_ID={shown(project)}; the Supabase CLI and pnpm e2e use it.")
    return ports


def containers():
    fields = ("{{.ID}}", "{{.Names}}", "{{.State}}", "{{.Status}}", "{{.Ports}}",
              '{{.Label "%s"}}' % stack_lock.PROJECT_LABEL, '{{.Label "%s"}}' % stack_lock.OWNER_LABEL)
    result = commands.docker("ps", "--all", "--format", "\t".join(fields))
    if result.returncode:
        raise CommandError("docker ps failed.")
    found = []
    for line in result.stdout.splitlines():
        parts = line.split("\t", len(fields) - 1)
        if len(parts) != len(fields):
            continue
        ident, name, state, status, ports, project, owner = parts
        found.append({"id": ident, "name": name, "state": state, "status": status, "project": project,
                      "owner": owner, "ports": {int(port) for port in re.findall(r":(\d+)->", ports)}})
    return found


def volume_projects():
    result = commands.docker("volume", "ls", "--filter", f"label={stack_lock.PROJECT_LABEL}",
                             "--format", '{{.Label "%s"}}' % stack_lock.PROJECT_LABEL)
    if result.returncode:
        raise CommandError("docker volume ls failed.")
    return {line.strip() for line in result.stdout.splitlines() if line.strip()}


def port_number(value, default):
    return int(value) if value and value.isdigit() and 0 < int(value) < 65536 else default


def dev_record_ports():
    """Ports npm run dev recorded for this checkout. The processes are not verified."""
    ports = set()
    for service in ("backend", "frontend"):
        try:
            text = (commands.ROOT / ".dev" / f"{service}.state").read_text(encoding="utf-8")
            record = dict(line.split("=", 1) for line in text.splitlines() if "=" in line)
            if verify_stack.same_checkout(record["root"], commands.ROOT):
                ports.add(int(record["port"]))
        except (OSError, ValueError, KeyError):
            continue
    return ports


def ports(found, actions):
    try:
        e2e_api = urlsplit(os.environ.get("E2E_API_URL", "")).port
    except ValueError:
        e2e_api = None
    listed = (
        (API_PORT, "local API: apps and browser tests"),
        (HARNESS_PORT, "local API: SQL harness"),
        (port_number(os.environ.get("PHEME_DEV_FRONTEND_PORT"), 3000), "development frontend"),
        (port_number(os.environ.get("PHEME_DEV_BACKEND_PORT"), 8000), "development backend"),
        (port_number(os.environ.get("E2E_FRONTEND_PORT"), 3100), "browser-test frontend"),
        (e2e_api or 8100, "browser-test backend"),
    )
    recorded = dev_record_ports()
    print("\nPorts")
    for port, purpose in listed:
        holders = [item for item in found or [] if item["state"] == "running" and port in item["ports"]]
        projects = sorted({shown(item["project"]) for item in holders if item["project"]})
        if projects:
            use = f"served by Docker project {', '.join(projects)}"
        elif holders:
            use = "published by a container outside any Supabase project; owner unknown"
        elif not commands.port_in_use(port):
            use = "free"
        elif port in recorded:
            use = "in use; npm run dev recorded this port here (process not verified)"
        else:
            use = "in use; owner unknown" if found is None else "in use by a process outside Docker; owner unknown"
            if port == API_PORT and found is not None:
                actions.append(f"Port {API_PORT} is held outside Docker, so no local project can start. Stop that "
                               "process if it is yours (docs/LOCAL_DEVELOPMENT.md#busy-ports-and-projects).")
        print(f"  {port:<6} {purpose:<34} {use}")


def kind(project):
    if project == commands.DEV_PROJECT:
        return "development: the persistent app database"
    if verify_stack.NAME.fullmatch(project):
        return "browser verification: disposable"
    if project == HARNESS:
        return "SQL harness: reset by every run"
    if project == OLD_HARNESS:
        return "SQL harness under its old name"
    return "not one of this repository's project names"


def claim_state(claim):
    if claim["owner"] and claim["state"] == "running":
        return "active"
    if claim["owner"] and claim["state"] == "exited" and claim["status"].startswith(
            f"Exited ({stack_lock.stack_holder.DRAINED})"):
        return "released"
    if claim["owner"] and claim["state"] == "created":
        return "pending"
    return "uncertain"


def protected(claim):
    return claim is not None and claim_state(claim) != "released"


def holder(claim):
    """The claim's holder in words, and whether it ran from this checkout."""
    match = re.fullmatch(r"(.*) \(pid (\d+), checkout (.*)\)", claim["owner"])
    if not match:
        return "holder unknown", None
    purpose, pid, checkout = match.groups()
    if re.match(r"(?:[A-Za-z]:)?[\\/]", purpose):
        purpose = re.split(r"[\\/]", purpose)[-1]
    here = verify_stack.same_checkout(checkout, commands.ROOT)
    where = "this checkout" if here else f"checkout {shown(checkout)}"
    return f"{shown(purpose)} (pid {pid}), {where}", here


def api_ports(project, members):
    return {port for item in members if item["state"] == "running" and item["name"] == f"supabase_kong_{project}"
            for port in item["ports"]}


def readiness(project, members, expected_port):
    service = re.compile(rf"supabase_(.+)_{re.escape(project)}")
    named = {}
    for item in members:
        match = service.fullmatch(item["name"])
        named[match.group(1) if match else item["name"]] = item
    required = ("db", "kong", "auth", "rest", "storage", "inbucket") if expected_port else ("db", "kong")
    problems = [f"{name} is missing" for name in required if name not in named]
    if expected_port and expected_port not in api_ports(project, members):
        problems.append(f"API port {expected_port} is not published")
    for name, item in sorted(named.items()):
        if item["state"] != "running":
            problems.append(f"{name} is not running")
        elif "(unhealthy)" in item["status"]:
            problems.append(f"{name} is unhealthy")
        elif "(health: starting)" in item["status"]:
            problems.append(f"{name} is still starting")
    return shown(", ".join(problems))


def verify_record(actions):
    """This checkout's verification project and run ID, if Docker confirms them."""
    if not verify_stack.RECORD.exists():
        return None, None, False
    try:
        name, run_id = verify_stack.read_record()
    except (verify_stack.VerifyStackError, OSError):
        actions.append("This checkout's verification record is unusable. Section 9 of "
                       ".agents/skills/verify-pheme/SKILL.md covers recovery.")
        return None, None, False
    return name, run_id, verify_stack.marker_exists(name, run_id)


class Project:
    def __init__(self, name, members, has_volumes, claim, record, dev_state):
        self.name = name
        self.members = members
        self.has_volumes = has_volumes
        self.claim = claim
        self.running = any(item["state"] == "running" for item in members)
        self.api_ports = sorted(api_ports(name, members))
        self.protected = protected(claim)
        record_name, self.run_id, confirmed = record
        self.mine = record_name == name and confirmed
        self.dev_state = dev_state if name == commands.DEV_PROJECT else None

    def owner(self):
        if self.mine:
            return "this checkout (.dev/verify-stack.json and its Docker ownership volume)"
        if self.dev_state == "current":
            return "started by npm run dev:local in this checkout"
        if self.dev_state == "foreign":
            return "started by dev:local from another checkout path"
        return "unknown; this checkout has no record of starting it"

    def advice(self):
        if self.protected:
            if claim_state(self.claim) == "uncertain":
                return "Settle its claim first, as under Needs action."
            return "Wait for that run to finish, or contact its owner."
        if self.mine:
            return f"Remove it when you are done: {commands.stop_verify(self.run_id)}"
        if verify_stack.NAME.fullmatch(self.name):
            return "It belongs to another run: wait for its owner to stop it, or ask them to."
        if self.dev_state == "current":
            return "npm run dev:stop stops it and keeps its data."
        if self.dev_state == "foreign":
            return "Run npm run dev:stop from the path that started it."
        if not self.running:
            return "No action needed."
        if self.name == commands.DEV_PROJECT:
            return f"If you started it, stop it and keep its data with: {commands.stop_dev_project()}"
        if self.name == HARNESS:
            return (f"If you started it and no other run has reused it: {commands.stop_harness()}"
                    " (from the checkout that started it).")
        if self.name == OLD_HARNESS:
            return f"If you started it, stop it as {RECOVERY} describes."
        return "Leave it to whoever started it."

    def describe(self, actions, incomplete):
        print(f"\n  {shown(self.name)}: {kind(self.name)}")
        ours = kind(self.name) != "not one of this repository's project names"
        if not self.running:
            left = ("containers and data remain" if self.members else
                    "data volumes remain" if self.has_volumes else "no containers or volumes")
            print(f"    state: stopped; {left}")
        else:
            served = f"API on port {', '.join(map(str, self.api_ports))}" if self.api_ports else "no API port"
            expected = HARNESS_PORT if self.name in (HARNESS, OLD_HARNESS) else API_PORT
            problems = readiness(self.name, self.members, expected if ours else None)
            status = f"not ready: {problems}" if problems else "ready"
            migrations = None
            if ours and problems and not self.protected:
                actions.append(f"{self.name} is only partly running ({problems}). {self.recovery()}")
            if ours and not problems:
                try:
                    migrations = self.migrations(actions)
                    if migrations:
                        status = "not ready: migrations differ"
                except CommandError:
                    status = "readiness unknown"
                    incomplete.append(f"Could not read migration history for {self.name}. Check Docker access "
                                      "and retry when PostgreSQL is ready.")
            print(f"    state: running, {served}; {status}")
            if migrations is not None:
                print(f"    migrations: {migrations or 'match this checkout'}")
        if self.claim:
            self.describe_claim(actions)
        else:
            print("    claim: none")
        if self.members or self.has_volumes:
            print(f"    owner: {self.owner()}")
        print(f"    next:  {self.advice()}")

    def recovery(self):
        if self.mine:
            return f"Remove it with {commands.stop_verify(self.run_id)}, then start a new run."
        if self.dev_state == "current":
            return "Run npm run dev:stop, which keeps its data, then npm run dev:local."
        return "Ask the owner before touching it."

    def migrations(self, actions):
        missing, unknown = commands.migration_gap(self.name)
        if not missing and not unknown:
            return ""
        gaps = []
        if missing:
            gaps.append(f"{len(missing)} of this checkout's are not applied, from {shown(missing[0])}")
        if unknown:
            gaps.append(f"{len(unknown)} applied are not in this checkout, from {shown(unknown[0])}")
        if not self.protected:
            if self.name == commands.DEV_PROJECT:
                actions.append("pheme does not match supabase/migrations/. If it is yours, "
                               "docs/LOCAL_DEVELOPMENT.md#manual-development applies pending ones and keeps the data.")
            elif self.mine:
                actions.append(f"{self.name} does not match supabase/migrations/. {self.recovery()}")
        return "; ".join(gaps)

    def describe_claim(self, actions):
        state = claim_state(self.claim)
        who, here = holder(self.claim)
        if state == "released":
            print("    claim: released cleanly (exit 42); the next run replaces it")
        elif state == "active":
            print(f"    claim: active, held by {who}")
        elif state == "pending":
            print(f"    claim: pending, by {who}; check again in a minute")
        else:
            print(f"    claim: UNCERTAIN ({shown(self.claim['status'])}), {who}")
            whose = {True: "This checkout held it.", False: "Another checkout held it: ask its owner first.",
                     None: "Its holder is unknown: treat the project as in use until you find who ran it."}[here]
            actions.append(f"The claim on {shown(self.name)} may still cover unfinished writes. {whose} Confirm "
                           f"nothing is writing, then remove only container {shown(self.claim['id'])} as {RECOVERY} "
                           "describes.")


def projects(found, actions, incomplete):
    volumes = volume_projects()
    members, claims = {}, {}
    for item in found:
        if item["project"]:
            members.setdefault(item["project"], []).append(item)
        elif item["name"].startswith("pheme-verification-"):
            claims[item["name"].removeprefix("pheme-verification-")] = item
    record = verify_record(actions)
    dev_state, dev_record = commands.dev_state()
    if dev_state == "foreign" and commands.db_container(commands.DEV_PROJECT) != dev_record["container"]:
        dev_state = "none"
    names = set(members) | volumes | set(claims)
    leftover = sorted(name for name, claim in claims.items()
                      if name not in members and name not in volumes and claim_state(claim) == "released")
    order = [commands.DEV_PROJECT, HARNESS, OLD_HARNESS]
    listed = sorted(names - set(leftover), key=lambda name: (
        kind(name) == "not one of this repository's project names",
        order.index(name) if name in order else len(order), name))

    print("\nSupabase projects in Docker" + ("" if listed else ": none"))
    for name in listed:
        project = Project(name, members.get(name, []), name in volumes, claims.get(name), record, dev_state)
        project.describe(actions, incomplete)
        if name == OLD_HARNESS and project.running and not project.protected:
            actions.append(f"{OLD_HARNESS} still uses the harness ports, so npm run test:db refuses. If you "
                           f"started it, stop it as {RECOVERY} describes.")
    if leftover:
        print(f"\nClaims released cleanly, with no project (no action needed): {shown(', '.join(leftover))}")

    record_name, run_id, confirmed = record
    check_record = record_name and not protected(claims.get(record_name))
    if check_record and record_name not in members and record_name not in volumes:
        fix = (f"Clear both with {commands.stop_verify(run_id)}" if confirmed else
               "Its ownership volume is missing too; section 9 of .agents/skills/verify-pheme/SKILL.md says when "
               "the record can be moved aside")
        actions.append(f".dev/verify-stack.json is stale: {record_name} no longer exists. {fix}.")
    elif check_record and not confirmed:
        actions.append(f"Docker does not confirm that {record_name} is this checkout's run. Leave it in place; "
                       "section 9 of .agents/skills/verify-pheme/SKILL.md covers recovery.")
    if dev_state == "stale" and not protected(claims.get(commands.DEV_PROJECT)):
        actions.append(".dev/dev-stack.json is stale: it does not match the pheme database now in Docker. "
                       "npm run dev:stop removes the record and leaves any other pheme running.")
    return members


def compare(expected, members, actions):
    """Set the ports the settings name against the ports projects actually serve."""
    serving = {}
    for name, items in members.items():
        for port in api_ports(name, items):
            serving.setdefault(port, name)
    harness = serving.get(HARNESS_PORT)
    if HARNESS_PORT in expected:
        actions.append(f"The application settings point at port {HARNESS_PORT}, reserved here for the SQL harness. "
                       "Harness runs reset their database. Run npm run dev:local to use pheme.")
    for port in sorted(expected - {HARNESS_PORT}):
        if port in serving:
            name = serving[port]
            if verify_stack.NAME.fullmatch(name):
                print(f"\nNote: the application settings point at port {port}, served by {shown(name)}, a disposable "
                      "test project. Data written there is deleted with it.")
        elif harness in (HARNESS, OLD_HARNESS):
            actions.append(f"The application settings expect the local API on port {port}, but nothing serves it. "
                           f"{shown(harness)} is running on port {HARNESS_PORT}: that is the SQL harness, not an "
                           f"app database. Start the app database with npm run dev:local; leave {shown(harness)} "
                           "running unless you started it.")
        else:
            print(f"\nNote: nothing serves port {port}, which the application settings expect. "
                  "npm run dev:local starts the app database.")


def docker_status():
    actions = []
    incomplete = []
    print("docker:status: read only. Nothing is started, stopped, claimed or changed.")
    expected = settings(actions)
    problem = docker_problem()
    found = None if problem else containers()
    ports(found, actions)
    if problem:
        print(f"\nDocker is unavailable: {problem}. Projects and claims were not inspected.")
        print("Start Docker and run this again; npm run doctor shows what still works without it.")
    else:
        members = projects(found, actions, incomplete)
        compare(expected, members, actions)
    if incomplete:
        print("\nIncomplete report")
        for reason in incomplete:
            print(f"  - {reason}")
    if actions:
        print("\nNeeds action")
        for action in actions:
            print(f"  - {action}")
    elif not problem and not incomplete:
        print("\nNothing needs action.")
    if problem or incomplete:
        return INCOMPLETE
    return ATTENTION if actions else 0


COMMANDS = {"doctor": doctor, "docker:status": docker_status}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1 or argv[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        return 0 if argv[-1:] in (["-h"], ["--help"]) else INCOMPLETE
    try:
        return COMMANDS[argv[0]]()
    except (CommandError, verify_stack.VerifyStackError, stack_lock.ClaimError, OSError):
        print(f"{argv[0]}: the report is incomplete. Check Docker access and checkout permissions, then retry.",
              file=sys.stderr)
        return INCOMPLETE


if __name__ == "__main__":
    sys.exit(main())
