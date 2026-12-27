"""Set up a checkout, develop locally and verify changes from the repository root.

npm runs this through scripts/commands.mjs with the root .venv interpreter.

  setup          pinned Supabase CLI, root .venv, frontend dependencies, Chromium
  dev:local      the persistent pheme project, local app settings and both
                 servers in this terminal until Ctrl+C
  dev:stop       stop what npm run dev and dev:local started in this checkout,
                 keeping the database
  test:db        the SQL harness on pheme-migrations
  test:smoke     the signed-in smoke tests on this checkout's own project
  test:e2e       browser tests on next dev; other arguments go to Playwright
  test:e2e:prod  browser tests on a production build; other arguments go to
                 Playwright

After a pass, the test commands delete what they created unless --keep is
given. After a failure they keep it and print how to remove it. A browser run
in which every selected test skipped is not a pass.
"""

import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from app_env import DATABASE_SETTINGS, FRONTEND_ENV, load_values

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "db"))

import stack_lock  # noqa: E402
import verify_stack  # noqa: E402

FRONTEND = ROOT / "frontend"
PLAYWRIGHT = FRONTEND / "node_modules" / "@playwright" / "test" / "cli.js"
COUNTS_REPORTER = FRONTEND / "e2e" / "support" / "result-counts.ts"
HARNESS = ROOT / "scripts" / "db" / "test_migrations.py"
API_PORT = 45321
API_URL = f"http://127.0.0.1:{API_PORT}"
DEV_PROJECT = "pheme"
DEV_RECORD = ROOT / ".dev" / "dev-stack.json"
WINDOWS = os.name == "nt"
INTERRUPTED = 130
BROWSER = {
    "test:smoke": ("e2e", ["e2e/smoke/"]),
    "test:e2e": ("e2e", []),
    "test:e2e:prod": ("e2e:prod", []),
}
# Each would point the run at a project or checkout other than the one it selects.
SHELL_TARGETS = (
    "E2E_SUPABASE_URL",
    "E2E_SUPABASE_ANON_KEY",
    "E2E_SUPABASE_SERVICE_ROLE_KEY",
    "PHEME_VERIFY_STACK_CHECKOUT",
)
FRONTEND_TARGETS = {"NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_API_URL"}


class CommandError(Exception):
    def __init__(self, message, code=1):
        super().__init__(message)
        self.code = code


def say(command, message):
    print(f"{command}: {message}", flush=True)


def warn(command, message):
    print(f"{command}: {message}", file=sys.stderr, flush=True)


def python_command(*args):
    try:
        python = str(Path(sys.executable).relative_to(ROOT))
    except ValueError:
        python = "python"
    return " ".join([python, *args])


def stop_verify(run_id):
    return python_command("scripts/db/verify_stack.py", "stop", "--run-id", run_id)


def stop_harness():
    return python_command(
        "scripts/db/stack_lock.py", "run", "--project", "pheme-migrations", "--",
        "node_modules/supabase/bin/supabase", "stop", "--workdir", ".migration-test", "--no-backup",
    )


def stop_dev_project():
    return python_command(
        "scripts/db/stack_lock.py", "run", "--project", DEV_PROJECT, "--",
        "node_modules/supabase/bin/supabase", "stop",
    )


def run(args, **kwargs):
    """Run a child to the end. Ctrl+C reaches it from the terminal, so only note it here."""
    interrupted = []
    previous = signal.signal(signal.SIGINT, lambda *_: interrupted.append(True))
    try:
        try:
            child = subprocess.Popen([str(arg) for arg in args], **kwargs)
        except OSError as error:
            raise CommandError(f"Could not run {args[0]}: {error}") from error
        code = child.wait()
    finally:
        signal.signal(signal.SIGINT, previous)
    # A child stopped by Ctrl+C exits with -SIGINT on POSIX and
    # STATUS_CONTROL_C_EXIT on Windows.
    if interrupted or code in (-signal.SIGINT, 0xC000013A):
        return INTERRUPTED
    return code


def tool(name, hint):
    found = shutil.which(name)
    if not found:
        raise CommandError(f"{name} is missing. {hint}")
    return found


def pnpm():
    return tool("pnpm", "Install pnpm 9 (npm install --global pnpm@9), then run npm run setup.")


def pinned_cli():
    return json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["devDependencies"]["supabase"]


def cli_version():
    try:
        binary = verify_stack.cli()
    except verify_stack.VerifyStackError:
        return None
    result = subprocess.run([binary, "--version"], capture_output=True, text=True, check=False)
    return result.stdout.strip() if result.returncode == 0 else None


def require_checkout(frontend=True):
    version = cli_version()
    if version != pinned_cli():
        raise CommandError(
            f"Expected the pinned Supabase CLI {pinned_cli()}, found {version or 'none'}. Run npm run setup."
        )
    if frontend and not PLAYWRIGHT.exists():
        raise CommandError("The frontend dependencies are missing. Run npm run setup.")


def docker(*args):
    try:
        return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise CommandError(f"Cannot run docker: {error}") from error


def docker_problem():
    try:
        result = docker("info", "--format", "{{.ServerVersion}}")
    except CommandError as error:
        return str(error)
    if result.returncode == 0:
        return None
    lines = [line.strip() for line in (result.stderr or result.stdout).splitlines() if line.strip()]
    return lines[-1] if lines else f"docker info exited with {result.returncode}"


def require_docker(command):
    problem = docker_problem()
    if problem:
        raise CommandError(
            f"Docker is unavailable ({problem}), so {command} did not run. Start Docker and run it again; "
            "the checks that need no Docker are in docs/LOCAL_DEVELOPMENT.md#fast-checks."
        )


def port_projects():
    result = docker(
        "ps", "--filter", f"publish={API_PORT}",
        "--format", '{{.Label "%s"}}\t{{.Names}}' % stack_lock.PROJECT_LABEL,
    )
    if result.returncode:
        raise CommandError(f"docker ps failed: {result.stderr.strip()}")
    projects = set()
    for line in result.stdout.splitlines():
        project, _, name = line.partition("\t")
        if project or name:
            projects.add(project or name)
    return projects


def port_in_use(port):
    # next dev binds localhost, which may resolve to either loopback address.
    for family, host in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family) as probe:
                probe.settimeout(1)
                if probe.connect_ex((host, port)) == 0:
                    return True
        except OSError:
            continue
    return False


def last_claim(project):
    result = docker(
        "container", "inspect", "--format",
        '{{.State.Status}}: {{index .Config.Labels "%s"}}' % stack_lock.OWNER_LABEL,
        f"pheme-verification-{project}",
    )
    return result.stdout.strip() if result.returncode == 0 else ""


def refuse_busy_api_port(projects):
    held = []
    for project in sorted(projects):
        claim = last_claim(project)
        held.append(f"{project} (last claim {claim})" if claim else project)
    raise CommandError(
        f"Port {API_PORT} is served by {', '.join(held)}. Only one project can use it, and this command "
        "never stops one it did not start. Wait for its owner to stop it; stop pheme from manual development "
        "with npm run dev:stop. See docs/LOCAL_DEVELOPMENT.md#busy-ports-and-projects. Nothing was changed.",
        stack_lock.BUSY,
    )


def require_free_api_port():
    projects = port_projects()
    if projects:
        refuse_busy_api_port(projects)
    if port_in_use(API_PORT):
        raise CommandError(
            f"Port {API_PORT} is in use by a process outside Docker. Stop it and run this again. "
            "Nothing was changed.",
            stack_lock.BUSY,
        )


def migration_gap(project):
    result = docker(
        "exec", f"supabase_db_{project}", "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres",
        "-c", "select version from supabase_migrations.schema_migrations",
    )
    if result.returncode:
        raise CommandError(f"Could not read the migration history of {project}: {result.stderr.strip()}")
    applied = set(result.stdout.split())
    expected = {path.name[:14] for path in (ROOT / "supabase" / "migrations").glob("*.sql")}
    return sorted(expected - applied), sorted(applied - expected)


def ready(project):
    serving = port_projects()
    if serving != {project}:
        found = ", ".join(sorted(serving)) or "nothing"
        raise CommandError(f"{project} does not serve port {API_PORT} (it is served by {found}).")
    missing, unknown = migration_gap(project)
    if missing or unknown:
        details = []
        if missing:
            details.append(f"{len(missing)} migrations missing, from {missing[0]}")
        if unknown:
            details.append(f"{len(unknown)} versions this checkout does not have, from {unknown[0]}")
        raise CommandError(f"{project} does not match supabase/migrations/: {'; '.join(details)}.")


def parse_keep(command, args, *, forward):
    keep = "--keep" in args
    rest = [arg for arg in args if arg != "--keep"]
    if rest and not forward:
        raise CommandError(f"{command} accepts only --keep; got {' '.join(rest)}.", 2)
    return keep, rest


def recorded_run(project):
    """The run ID in this checkout's record, if the record names project."""
    try:
        name, run_id = verify_stack.read_record()
    except verify_stack.VerifyStackError:
        return None
    return run_id if name == project else None


def removal(project, run_id):
    if recorded_run(project) != run_id:
        return (f"This checkout's record changed. Establish who started {project} before removing "
                "anything (.agents/skills/verify-pheme/SKILL.md, section 9).")
    return f"Remove it with: {stop_verify(run_id)}"


def browser_target():
    if verify_stack.RECORD.exists():
        try:
            name, run_id = verify_stack.read_record()
            verify_stack.require_owner(name, run_id)
        except verify_stack.VerifyStackError as error:
            raise CommandError(
                f"{error} Nothing was changed. Section 9 of .agents/skills/verify-pheme/SKILL.md says when a "
                f"stale {verify_stack.RECORD.relative_to(ROOT).as_posix()} can be moved aside.",
                stack_lock.FAILED,
            ) from error
        return name, run_id, False
    require_free_api_port()
    return f"pheme-verify-{secrets.token_hex(3)}", secrets.token_hex(16), True


def start_browser_project(command, lease, project, run_id):
    with verify_stack.checkout_lock():
        verify_stack.require_empty_checkout()
        try:
            verify_stack.create(lease, project, run_id)
        except (KeyboardInterrupt, verify_stack.VerifyStackError, stack_lock.ClaimError, OSError):
            if recorded_run(project) == run_id:
                warn(command, f"Startup of {project} did not finish. Follow any claim recovery in "
                              f"docs/MIGRATIONS.md#reproducible-verification first. Then run: {stop_verify(run_id)}")
            raise
    say(command, f"Started {project} for this run.")


def playwright_command(node, targets, forwarded):
    # Not pnpm run: on Windows pnpm is a batch file, and cmd.exe would read a
    # filter such as "a|b" as a pipe.
    args = [*targets, *forwarded]
    end = args.index("--") if "--" in args else len(args)
    for index in reversed(range(end)):
        if args[index] == "--add-reporter" and index + 1 < end:
            args[index + 1] += f",{COUNTS_REPORTER}"
            break
        if args[index].startswith("--add-reporter="):
            args[index] += f",{COUNTS_REPORTER}"
            break
    else:
        args[end:end] = ["--add-reporter", str(COUNTS_REPORTER)]
    return [node, PLAYWRIGHT, "test", *args]


def browser_env(command, project, script, reservation, results):
    # Windows Python keeps the root script's event as NPM_LIFECYCLE_EVENT,
    # which would shadow the one set here.
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("NPM_LIFECYCLE_")}
    for name in SHELL_TARGETS:
        if env.pop(name, None) is not None:
            say(command, f"Ignoring {name} from this shell; the run uses {project}.")
    env["SUPABASE_PROJECT_ID"] = project
    # As pnpm run sets it: the config builds for production under e2e:prod.
    env["npm_lifecycle_event"] = script
    env["PHEME_BROWSER_CLAIM"] = json.dumps({**reservation, "apiUrl": API_URL})
    env["E2E_RESULTS_FILE"] = str(results)
    # A failed run would otherwise serve its HTML report until Ctrl+C.
    env["PLAYWRIGHT_HTML_OPEN"] = "never"
    if script == "e2e:prod":
        env["E2E_REQUIRE_PRODUCTION"] = "1"
    return env


def result_counts(results):
    try:
        counts = json.loads(results.read_text(encoding="utf-8"))
        return counts["passed"], counts["skipped"]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def teardown(command, lease, project, run_id):
    try:
        with verify_stack.checkout_lock():
            if recorded_run(project) != run_id:
                raise verify_stack.VerifyStackError(f"This checkout's record no longer names {project}.")
            verify_stack.delete(lease, project, run_id)
    except (verify_stack.VerifyStackError, stack_lock.ClaimError) as error:
        warn(command, f"Teardown of {project} is incomplete: {error} Follow any claim recovery named above "
                      f"(docs/MIGRATIONS.md#reproducible-verification), then run: {stop_verify(run_id)}")
        return stack_lock.FAILED
    say(command, f"Deleted {project} and its data.")
    return 0


def browser(command, args):
    keep, forwarded = parse_keep(command, args, forward=True)
    for name in ("CI", "PLAYWRIGHT_BASE_URL"):
        if os.environ.get(name):
            raise CommandError(
                f"{name} is set, so Playwright would not start its own servers. Unset it, or run pnpm e2e "
                "from frontend/ with your own servers (frontend/README.md#running-e2e-tests)."
            )
    require_checkout()
    pnpm()  # Playwright starts the web servers with pnpm exec.
    node = tool("node", "Install Node.js 20.")
    require_docker(command)
    project, run_id, created = browser_target()
    try:
        lease = stack_lock.claim(project, f"npm run {command}")
    except stack_lock.StackBusy as error:
        raise CommandError(f"{error} Wait for the holder to finish, then retry.", stack_lock.BUSY) from error
    with lease:
        if created:
            start_browser_project(command, lease, project, run_id)
        if recorded_run(project) != run_id:
            raise CommandError(f"This checkout's record no longer names {project} from this run.")
        verify_stack.require_owner(project, run_id)
        if not created:
            say(command, f"Using {project}, which this checkout already had. It stays after this run.")
        kept = f"Kept {project} for inspection" if created else f"{project} stays, as it was here before this run"
        try:
            ready(project)
        except CommandError as error:
            raise CommandError(f"{error} {kept}. {removal(project, run_id)}", error.code) from error
        script, targets = BROWSER[command]
        mode = "a production build" if script == "e2e:prod" else "next dev"
        with tempfile.TemporaryDirectory() as results:
            report = Path(results) / "results.json"
            code = run(playwright_command(node, targets, forwarded), cwd=FRONTEND,
                       env=browser_env(command, project, script, lease.reservation, report))
            counts = result_counts(report)
        if code:
            outcome = "was interrupted" if code == INTERRUPTED else f"failed (exit {code})"
            warn(command, f"Playwright {outcome} on {project} ({mode}). Reports are in frontend/playwright-report/.")
            warn(command, f"{kept}. When you are done: {removal(project, run_id)}")
            return code
        status = 0
        options = forwarded[:forwarded.index("--")] if "--" in forwarded else forwarded
        listing = "--list" in options
        if listing:
            say(command, f"Listed Playwright tests on {project}. No tests were executed.")
        elif counts is None:
            warn(command, f"Playwright exited 0 without result counts. Verification is inconclusive. "
                          f"{kept}. {removal(project, run_id)}")
            return 1
        elif counts[0] == 0:
            warn(command, f"No test ran on {project} ({mode}): {counts[1]} skipped, and a skip is not a pass.")
            status = 1
        else:
            say(command, f"Playwright passed on {project} ({mode}): {counts[0]} passed, {counts[1]} skipped.")
        if not listing and counts and counts[1] and command == "test:e2e":
            say(command, "Tests that need a production build skip on next dev. npm run test:e2e:prod runs them.")
        if not created:
            say(command, f"{project} was here before this run, so it stays. {removal(project, run_id)}")
            return status
        if keep:
            say(command, f"Kept {project} (--keep); later runs from this checkout reuse it. {removal(project, run_id)}")
            return status
        return teardown(command, lease, project, run_id) or status


def test_db(command, args):
    keep, _ = parse_keep(command, args, forward=False)
    require_checkout(frontend=False)
    require_docker(command)
    code = run([sys.executable, HARNESS, *([] if keep else ["--cleanup"])], cwd=ROOT)
    if code == 0:
        if keep:
            say(command, f"Kept pheme-migrations (--keep). If you started it and no other run has reused it, "
                         f"delete it with: {stop_harness()}")
        say(command, "passed.")
        return 0
    outcome = "was interrupted" if code == INTERRUPTED else f"did not pass (exit {code})"
    # Only the harness knows whether it claimed and reset the project.
    warn(command, f"The SQL harness {outcome}. The messages above say whether it kept pheme-migrations "
                  "and how to delete it (docs/MIGRATIONS.md#reproducible-verification).")
    return code


def db_container(project):
    result = docker("container", "inspect", "--format", "{{.Id}}", f"supabase_db_{project}")
    if result.returncode == 0:
        return result.stdout.strip()
    if "no such" in result.stderr.lower():
        return None
    raise CommandError(f"Could not inspect supabase_db_{project}: {result.stderr.strip()}")


def dev_state():
    """none, foreign (another checkout or platform), stale, or current."""
    if not DEV_RECORD.exists():
        return "none", None
    try:
        record = json.loads(DEV_RECORD.read_text(encoding="utf-8"))
        checkout, container = record["checkout"], record["container"]
    except (ValueError, KeyError, TypeError):
        return "stale", None
    if not verify_stack.same_checkout(checkout, ROOT):
        return "foreign", record
    return ("current" if db_container(DEV_PROJECT) == container else "stale"), record


def foreign_record(record):
    return (
        f"{DEV_RECORD.relative_to(ROOT).as_posix()} was written from {record['checkout']}, not from this "
        "checkout's path. Run npm run dev:stop there. Nothing was changed."
    )


def use_running_dev_project(command, state):
    if port_projects() != {DEV_PROJECT}:
        return False
    if state == "current":
        say(command, f"Using {DEV_PROJECT}, which this checkout started.")
    else:
        say(command, f"Using the running {DEV_PROJECT} project. This checkout did not start it, "
                     "so npm run dev:stop leaves it running.")
    return True


def start_dev_project(command):
    with verify_stack.checkout_lock():
        state, record = dev_state()
        if state == "foreign":
            raise CommandError(foreign_record(record))
        if state == "stale":
            DEV_RECORD.unlink()
        if use_running_dev_project(command, state):
            return
        require_free_api_port()
        with stack_lock.claim(DEV_PROJECT, "dev:local start") as lease:
            # Another checkout may have started it since the checks above.
            if use_running_dev_project(command, state):
                return
            require_free_api_port()
            if db_container(DEV_PROJECT) is not None:
                # supabase start would only report the running database.
                problem = (f"Docker already has supabase_db_{DEV_PROJECT}, but nothing serves port {API_PORT}, "
                           f"so {DEV_PROJECT} is only partly running.")
                if state == "current":
                    raise CommandError(f"{problem} This checkout started it: npm run dev:stop stops it and keeps "
                                       "its data. Then run this again.", stack_lock.BUSY)
                raise CommandError(f"{problem} This checkout did not start it, so it was left alone. If you "
                                   f"started it, stop it, keeping its data, with: {stop_dev_project()} Then run "
                                   "this again.", stack_lock.BUSY)
            # supabase start prints the stack's keys on stdout and its progress on stderr.
            if lease.run([verify_stack.cli(), "start"], cwd=ROOT, stdout=subprocess.DEVNULL).returncode:
                raise CommandError(
                    f"supabase start failed for {DEV_PROJECT}; see above. If a message names an ownership "
                    "container, follow docs/MIGRATIONS.md#reproducible-verification first. Then stop what "
                    f"started, keeping its data, with: {stop_dev_project()}"
                )
            container = db_container(DEV_PROJECT)
            if container is None:
                raise CommandError(f"supabase start returned, but supabase_db_{DEV_PROJECT} is missing.")
            DEV_RECORD.write_text(json.dumps({"checkout": str(ROOT), "container": container}) + "\n",
                                  encoding="utf-8")
    say(command, f"Started {DEV_PROJECT}. Its data persists; npm run dev:stop stops it and keeps the data.")


def port_setting(name, default):
    value = os.environ.get(name, str(default))
    if not value.isdigit() or not 0 < int(value) < 65536:
        raise CommandError(f"{name} must be a port number, got {value!r}.", 2)
    return int(value)


def answers(url, expect=None):
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            return expect is None or expect in response.read(4096).decode("utf-8", "replace")
    except (OSError, urllib.error.URLError):
        return False


def stop_child(child):
    if child.poll() is not None:
        return
    if WINDOWS:
        subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, check=False)
    else:
        try:
            os.killpg(child.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
    try:
        child.wait(15)
    except subprocess.TimeoutExpired:
        if not WINDOWS:
            os.killpg(child.pid, signal.SIGKILL)
        child.wait(5)


def server_envs(command, backend_port, frontend_port):
    """Both servers' environments, without shell settings that override the files dev:local wrote."""
    env = {}
    for key, value in os.environ.items():
        # The backend reads its settings in any case.
        if key.lower() in DATABASE_SETTINGS or key.upper() in FRONTEND_TARGETS:
            say(command, f"Ignoring {key} from this shell; both servers use the local project.")
        else:
            env[key] = value
    backend_env = dict(env)
    if frontend_port != 3000:
        backend_env["CORS_ORIGINS"] = json.dumps([f"http://localhost:{frontend_port}"])
    local = load_values(ROOT / FRONTEND_ENV)
    if local.get("next_public_supabase_url") != API_URL or not local.get("next_public_supabase_anon_key"):
        raise CommandError(f"Cannot confirm the local Supabase settings in {FRONTEND_ENV}.")
    return backend_env, dict(
        env,
        NEXT_PUBLIC_SUPABASE_URL=API_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY=local["next_public_supabase_anon_key"],
        NEXT_PUBLIC_API_URL=f"http://localhost:{backend_port}",
    )


def serve(command, backend_port, frontend_port):
    backend_env, frontend_env = server_envs(command, backend_port, frontend_port)
    # Each server gets its own process group, so stopping one reaches everything it started.
    group = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
    servers = {
        "backend": ([sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1",
                     "--port", str(backend_port), "--reload"], ROOT / "backend", backend_env),
        "frontend": ([pnpm(), "dev", "--hostname", "localhost", "--port", str(frontend_port)],
                     FRONTEND, frontend_env),
    }
    probes = {
        "backend": (f"http://127.0.0.1:{backend_port}/", "pheme-api"),
        "frontend": (f"http://localhost:{frontend_port}/sign-in", None),
    }
    children = {}

    def interrupt(*_):
        raise KeyboardInterrupt

    if not WINDOWS:
        signal.signal(signal.SIGTERM, interrupt)
        signal.signal(signal.SIGHUP, interrupt)
    try:
        for name, (args, cwd, child_env) in servers.items():
            children[name] = subprocess.Popen(args, cwd=cwd, env=child_env, **group)
        waiting = set(probes)
        deadline = time.monotonic() + port_setting("PHEME_DEV_READY_TIMEOUT", 90)
        while True:
            for name, child in children.items():
                if child.poll() is not None:
                    warn(command, f"The {name} server exited with {child.returncode}; stopping the other one.")
                    return child.returncode or 1
            for name in list(waiting):
                if answers(*probes[name]):
                    waiting.discard(name)
                    if not waiting:
                        say(command, f"Ready: http://localhost:{frontend_port} (API http://127.0.0.1:{backend_port}). "
                                     "Ctrl+C stops both servers.")
            if waiting and time.monotonic() > deadline:
                warn(command, f"No answer yet from {' and '.join(sorted(waiting))}; still waiting. "
                              "Check the output above.")
                deadline = float("inf")
            time.sleep(0.5)
    except KeyboardInterrupt:
        return 0
    finally:
        for child in children.values():
            stop_child(child)
        say(command, f"Servers stopped. {DEV_PROJECT} keeps running with its data; npm run dev:stop stops it.")


def dev_local(command, args):
    if args:
        raise CommandError(f"{command} takes no arguments.", 2)
    require_checkout()
    require_docker(command)
    backend_port = port_setting("PHEME_DEV_BACKEND_PORT", 8000)
    frontend_port = port_setting("PHEME_DEV_FRONTEND_PORT", 3000)
    busy = [str(port) for port in (backend_port, frontend_port) if port_in_use(port)]
    if busy:
        raise CommandError(
            f"Port {' and '.join(busy)} is already in use, and {command} starts nothing over another process. "
            "Find the holder as docs/LOCAL_DEVELOPMENT.md#busy-ports-and-projects shows, or set "
            "PHEME_DEV_BACKEND_PORT and PHEME_DEV_FRONTEND_PORT. Nothing was changed.",
            stack_lock.BUSY,
        )
    start_dev_project(command)
    missing, unknown = migration_gap(DEV_PROJECT)
    if missing:
        warn(command, f"{DEV_PROJECT} lacks {len(missing)} of this checkout's migrations, from {missing[0]}. "
                      "docs/LOCAL_DEVELOPMENT.md#manual-development applies them and keeps the data.")
    if unknown:
        warn(command, f"{DEV_PROJECT} has {len(unknown)} migration versions this checkout does not have.")
    env = dict(os.environ, SUPABASE_PROJECT_ID=DEV_PROJECT)
    code = run([sys.executable, ROOT / "scripts" / "configure_local_env.py"], cwd=ROOT, env=env)
    if code:
        raise CommandError("Could not point the applications at the local project; see above.", code)
    return serve(command, backend_port, frontend_port)


def stop_dev_stack(command):
    with verify_stack.checkout_lock():
        state, record = dev_state()
        if state == "none":
            say(command, f"No {DEV_PROJECT} project started by dev:local is recorded here; nothing to stop.")
            return 0
        if state == "foreign":
            warn(command, foreign_record(record))
            return stack_lock.FAILED
        if state == "current":
            with stack_lock.claim(DEV_PROJECT, "dev:stop") as lease:
                if db_container(DEV_PROJECT) == record["container"]:
                    if lease.run([verify_stack.cli(), "stop"], cwd=ROOT).returncode:
                        raise CommandError(
                            f"supabase stop failed for {DEV_PROJECT}; the record stays. Follow any claim "
                            f"recovery it names, then run npm run dev:stop again.", stack_lock.FAILED)
                    left = docker("ps", "--all", "--quiet", "--filter",
                                  f"label={stack_lock.PROJECT_LABEL}={DEV_PROJECT}")
                    if left.returncode or left.stdout.strip():
                        raise CommandError(f"Containers of {DEV_PROJECT} remain after supabase stop; the record "
                                           "stays. Run npm run dev:stop again.", stack_lock.FAILED)
                    DEV_RECORD.unlink()
                    say(command, f"Stopped {DEV_PROJECT}. Its database and storage are kept.")
                    return 0
        DEV_RECORD.unlink()
        say(command, f"The running {DEV_PROJECT}, if any, is not the one this checkout started, so it was left "
                     "alone. Removed the stale record.")
        return 0


def dev_stop(command, args):
    if args:
        raise CommandError(f"{command} takes no arguments.", 2)
    code = 0
    if not WINDOWS:
        code = run(["bash", ROOT / "scripts" / "stop-dev.sh"], cwd=ROOT)
    elif any((ROOT / ".dev" / f"{name}.state").exists() for name in ("backend", "frontend")):
        say(command, "Servers recorded in .dev/*.state come from npm run dev on macOS, Linux or WSL; "
                     "stop them there.")
    return stop_dev_stack(command) or code


def setup(command, args):
    if args:
        raise CommandError(f"{command} takes no arguments.", 2)
    venv = ROOT / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
    other = ROOT / ".venv" / ("bin/python" if WINDOWS else "Scripts/python.exe")
    if not venv.exists() and other.exists():
        raise CommandError(
            "The root .venv was made on another platform. Windows and WSL need separate clones, because "
            ".venv and node_modules differ. Nothing was changed."
        )

    def step(label, args, cwd=ROOT):
        say(command, label)
        code = run(args, cwd=cwd)
        if code:
            raise CommandError(f"{label} failed (exit {code}).", code)

    pinned = pinned_cli()
    if cli_version() != pinned:
        step("Installing the pinned Supabase CLI with npm ci", [tool("npm", "Install Node.js 20."), "ci"])
        if cli_version() != pinned:
            raise CommandError(f"The Supabase CLI is not {pinned} after npm ci; its download may have failed. "
                               "Run npm run setup again.")
    if not venv.exists():
        step(f"Creating .venv with Python {sys.version.split()[0]}", [sys.executable, "-m", "venv", ROOT / ".venv"])
    version = subprocess.run([venv, "-c", "import sys; print(sys.version.split()[0])"],
                             capture_output=True, text=True, check=False).stdout.strip()
    if not version.startswith("3.12."):
        say(command, f".venv uses Python {version or 'unknown'}; CI uses 3.12.")
    step("Installing the backend dependencies into .venv",
         [venv, "-m", "pip", "install", "--disable-pip-version-check", "-r", "backend/requirements-dev.txt"])
    runner = pnpm()
    pnpm_version = subprocess.run([runner, "--version"], capture_output=True, text=True, check=False).stdout.strip()
    if not pnpm_version.startswith("9."):
        say(command, f"Found pnpm {pnpm_version or 'of unknown version'}; CI uses pnpm 9. If the install below "
                     "fails, run npm install --global pnpm@9 and run setup again.")
    step("Installing the frontend dependencies from pnpm-lock.yaml", [runner, "install", "--frozen-lockfile"],
         cwd=FRONTEND)
    step("Installing Playwright's Chromium", [runner, "exec", "playwright", "install", "chromium"], cwd=FRONTEND)
    problem = docker_problem()
    if problem:
        say(command, f"Docker is unavailable ({problem}). Start it before test:db, test:smoke, test:e2e "
                     "or dev:local; the other checks need no Docker.")
    say(command, f"Done: Supabase CLI {pinned}, Python {version} in .venv, frontend dependencies and Chromium.")
    return 0


COMMANDS = {
    "setup": setup,
    "dev:local": dev_local,
    "dev:stop": dev_stop,
    "test:db": test_db,
    "test:smoke": browser,
    "test:e2e": browser,
    "test:e2e:prod": browser,
}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if not argv or argv[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        return 0 if argv[:1] in (["-h"], ["--help"]) else 2
    command, args = argv[0], argv[1:]
    try:
        return COMMANDS[command](command, args)
    except CommandError as error:
        warn(command, str(error))
        return error.code
    except stack_lock.StackBusy as error:
        warn(command, str(error))
        return stack_lock.BUSY
    except (verify_stack.VerifyStackError, stack_lock.ClaimError, OSError) as error:
        warn(command, str(error))
        return stack_lock.FAILED
    except KeyboardInterrupt:
        warn(command, "Interrupted. Anything already started stays; the messages above say how to remove it.")
        return INTERRUPTED


if __name__ == "__main__":
    sys.exit(main())
