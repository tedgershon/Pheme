"""Exercise real ownership on disposable project names. Requires a local Docker engine."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import select
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
from uuid import uuid4

import stack_holder
import stack_lock
import test_migrations

HELPER = str(Path(stack_lock.__file__).resolve())
# Includes cold Docker Desktop/WSL startup. Tests synchronize on observable
# state; this deadline only bounds a stuck process.
PROCESS_TIMEOUT = 120


def wait_for(predicate, seconds=PROCESS_TIMEOUT):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise AssertionError("Timed out waiting for the disposable contender")
        time.sleep(0.05)


class Contenders(unittest.TestCase):
    def setUp(self):
        self.project = "test-" + uuid4().hex
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)

    def command(self, code, *args):
        return [sys.executable, HELPER, "run", "--project", self.project, "--",
                sys.executable, "-c", code, *map(str, args)]

    def contender(self):
        return subprocess.run(self.command("pass"), cwd=self.work,
                              capture_output=True, text=True, timeout=PROCESS_TIMEOUT)

    def test_browser_refuses_harness_before_writes_and_later_harness_succeeds(self):
        work = self.work / ".migration-test"
        with (mock.patch.object(test_migrations, "CLI", Path(sys.executable)),
              mock.patch.object(test_migrations, "PROJECT", self.project),
              mock.patch.object(test_migrations, "WORK", work),
              mock.patch.object(test_migrations, "bootstrap", side_effect=work.mkdir)):
            with stack_lock.claim(self.project, "the browser suite"):
                with self.assertRaisesRegex(SystemExit, "in use by the browser suite"):
                    test_migrations.main([])
                self.assertFalse(work.exists())
                with stack_lock.claim(self.project + "-independent", "another stack"):
                    self.assertEqual(self.contender().returncode, stack_lock.BUSY)
            test_migrations.main([])
            self.assertTrue(work.is_dir())

    def test_browser_reservation_is_refused_during_bootstrap(self):
        def bootstrap():
            with self.assertRaisesRegex(stack_lock.StackBusy, "the migration harness"):
                stack_lock.reserve(self.project, "the browser suite")
        with (mock.patch.object(test_migrations, "CLI", Path(sys.executable)),
              mock.patch.object(test_migrations, "PROJECT", self.project),
              mock.patch.object(test_migrations, "bootstrap", side_effect=bootstrap)):
            test_migrations.main([])
        with stack_lock.claim(self.project, "a later browser"):
            pass

    def test_live_child_keeps_claim_after_wrapper_death(self):
        ready, finish, fixture = (self.work / n for n in ("ready", "finish", "fixture"))
        fixture.write_text("first")
        child = """
from pathlib import Path
import sys, time
ready, finish, fixture = map(Path, sys.argv[1:4])
ready.touch()
deadline = time.monotonic() + int(sys.argv[4])
while not finish.exists() and time.monotonic() < deadline:
    time.sleep(.05)
fixture.write_text('original child finished')
"""
        wrapper = subprocess.Popen(self.command(child, ready, finish, fixture, PROCESS_TIMEOUT))
        try:
            wait_for(ready.exists)
            wrapper.kill()
            wrapper.wait(10)
            write = self.command("from pathlib import Path; import sys; Path(sys.argv[1]).write_text('second')", fixture)
            second = subprocess.run(write, cwd=self.work, capture_output=True, timeout=PROCESS_TIMEOUT)
            self.assertEqual(second.returncode, stack_lock.BUSY, second.stderr)
            self.assertEqual(fixture.read_text(), "first")
        finally:
            finish.touch()
            if wrapper.poll() is None:
                wrapper.wait(PROCESS_TIMEOUT)
        wait_for(lambda: fixture.read_text() == "original child finished")
        def later():
            result = self.contender()
            self.assertIn(result.returncode, (0, stack_lock.BUSY), result.stderr)
            return result.returncode == 0
        wait_for(later)

    @unittest.skipUnless(os.name == "nt" and os.getenv("PHEME_TEST_WSL_DISTRO"),
                         "set PHEME_TEST_WSL_DISTRO on a Windows Docker Desktop host")
    def test_windows_and_wsl_contend_in_both_directions(self):
        def mounted(path):
            path = path.resolve()
            return "/mnt/" + path.drive[0].lower() + path.as_posix()[2:]

        # Use the Windows Docker CLI through WSL interop when this distro has no
        # native Docker integration. Both Python processes still own native sockets.
        script = self.work / "contender.py"
        script.write_text("""
import os, pathlib, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, sys.argv[1])
import stack_lock
work = pathlib.Path(__file__).parent
with tempfile.TemporaryDirectory() as d:
    if not shutil.which("docker") or subprocess.run(["docker", "info"], capture_output=True).returncode:
        pathlib.Path(d, "docker").symlink_to(shutil.which("docker.exe"))
        os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    try:
        stack_lock.reserve(sys.argv[2], "WSL contender")
    except stack_lock.StackBusy:
        (work / "refused").touch()
    else:
        raise AssertionError("WSL acquired the Windows holder's project")
    for signal in ["start", "finish"]:
        deadline = time.monotonic() + int(sys.argv[3])
        while not (work / signal).exists():
            if time.monotonic() > deadline:
                raise TimeoutError(signal)
            time.sleep(.05)
        if signal == "start":
            lease = stack_lock.claim(sys.argv[2], "WSL holder")
            (work / "held").touch()
    lease.__exit__(None, None, None)
""", encoding="utf-8")
        with stack_lock.claim(self.project, "Windows holder"):
            child = subprocess.Popen(["wsl", "-d", os.environ["PHEME_TEST_WSL_DISTRO"],
                                      "--exec", "python3", "-B", mounted(script),
                                      mounted(Path(HELPER).parent), self.project, str(PROCESS_TIMEOUT)])
            self.addCleanup(child.wait, PROCESS_TIMEOUT)
            wait_for((self.work / "refused").exists)
        (self.work / "start").touch()
        try:
            wait_for((self.work / "held").exists)
            self.assertEqual(self.contender().returncode, stack_lock.BUSY)
        finally:
            (self.work / "finish").touch()
        self.assertEqual(child.wait(PROCESS_TIMEOUT), 0)
        self.assertEqual(self.contender().returncode, 0)

    def test_simultaneous_reservations_have_one_winner(self):
        # Synchronize immediately after both observed an unused project name.
        # The loser's retry can find the winner's name reserved before Docker
        # can inspect it; only each first check has a partner at the barrier.
        barrier = threading.Barrier(2, timeout=15)
        check = stack_lock.check_existing
        first = threading.local()
        def simultaneous_check(name, project):
            check(name, project)
            if not getattr(first, "checked", False):
                first.checked = True
                barrier.wait()

        def contender():
            try:
                return stack_lock.reserve(self.project, "simultaneous contender")
            except stack_lock.StackBusy:
                return None

        with mock.patch.object(stack_lock, "check_existing", simultaneous_check):
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda _: contender(), range(2)))
        winners = [reservation for reservation in results if reservation]
        self.assertEqual(len(winners), 1)
        with stack_lock.StackLease(winners[0]):
            self.assertEqual(self.contender().returncode, stack_lock.BUSY)

    def test_failed_command_releases(self):
        result = subprocess.run(self.command("raise SystemExit(7)"), timeout=PROCESS_TIMEOUT)
        self.assertEqual(result.returncode, 7)
        self.assertEqual(self.contender().returncode, 0)

    def test_interrupted_exit_requires_recovery_but_spawn_failure_releases(self):
        with stack_lock.claim(self.project, "failed spawn") as lease:
            result = lease.run([str(self.work / "missing-command")], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
        with self.assertRaisesRegex(stack_lock.ClaimError, "confirm clean release"):
            with stack_lock.claim(self.project, "interrupted") as lease:
                self.addCleanup(stack_lock.docker, "rm", lease.container)
                result = lease.run([sys.executable, "-c", "raise SystemExit(130)"], capture_output=True)
        self.assertEqual(result.returncode, 130)
        with self.assertRaisesRegex(stack_lock.ClaimError, "Cannot confirm"):
            stack_lock.reserve(self.project, "later run")

    def test_interrupted_docker_stop_cannot_release_while_shutdown_continues(self):
        # Keep PID 1 alive after Docker accepts the stop, long enough to try
        # a successor. Only this test's disposable container receives a signal.
        script = "trap 'echo stopping; sleep 30; exit 0' TERM; echo ready; while :; do sleep .1; done"
        target = stack_lock.docker("run", "--detach", "bash:5", "bash", "-c", script)
        target.check_returncode()
        target_id = target.stdout.strip()
        self.addCleanup(stack_lock.docker, "rm", "--force", target_id)
        wait_for(lambda: "ready" in stack_lock.docker("logs", target_id).stdout)
        original = subprocess.Popen

        def interrupt_client(args, *pos, **kwargs):
            child = original(args, *pos, **kwargs)
            if args[:2] == ["docker", "stop"]:
                try:
                    wait_for(lambda: "stopping" in stack_lock.docker("logs", target_id).stdout, 15)
                    self.assertIsNone(child.poll())
                finally:
                    child.kill()
                    child.wait(10)
            return child

        with self.assertRaisesRegex(stack_lock.ClaimError, "confirm clean release"):
            with stack_lock.claim(self.project, "slow shutdown") as lease:
                self.addCleanup(stack_lock.docker, "rm", lease.container)
                self.addCleanup(signal.signal, signal.SIGINT, signal.getsignal(signal.SIGINT))
                with (mock.patch.dict(os.environ, PHEME_COMMAND_CLAIM=json.dumps(lease.reservation)),
                      mock.patch.object(subprocess, "Popen", interrupt_client)):
                    code = stack_lock.supervise(["docker", "stop", "--timeout", "45", target_id])
                    self.assertNotEqual(code, 0)
        with self.assertRaisesRegex(stack_lock.ClaimError, "Cannot confirm"):
            stack_lock.reserve(self.project, "successor")
        self.assertEqual(stack_lock.docker("inspect", "--format", "{{.State.Running}}",
                                           target_id).stdout.strip(), "true")
        # Explicit recovery is safe only once the pending operation is over.
        stack_lock.docker("kill", target_id).check_returncode()
        stack_lock.docker("wait", target_id).check_returncode()
        stack_lock.docker("rm", lease.container).check_returncode()
        with stack_lock.claim(self.project, "after recovery"):
            pass

    def test_pinned_cli_looks_up_only_the_claimed_project(self):
        # Use status on a nonexistent database. Neither the generated config
        # nor the shell should be able to redirect it to a different project.
        config = self.work / "supabase" / "config.toml"
        config.parent.mkdir()
        config.write_text(f'project_id = "{self.project}-config"\n', encoding="utf-8")
        with (mock.patch.dict(os.environ, SUPABASE_PROJECT_ID=self.project + "-shell"),
              stack_lock.claim(self.project, "CLI target check") as lease):
            result = lease.run([str(test_migrations.CLI), "status", "--workdir", str(self.work)],
                               text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stderr, rf"supabase_db_{self.project}(?![-\w])")

    def test_transport_loss_cannot_certify_a_live_command(self):
        ready, finish = self.work / "ready", self.work / "finish"
        child = """
from pathlib import Path
import sys, time
Path(sys.argv[1]).touch()
deadline = time.monotonic() + int(sys.argv[3])
while not Path(sys.argv[2]).exists() and time.monotonic() < deadline:
    time.sleep(.05)
"""
        lease = stack_lock.claim(self.project, "interrupted forwarding")
        self.addCleanup(stack_lock.docker, "rm", lease.container)
        self.addCleanup(lease.connection.close)
        with (socket.create_server(("127.0.0.1", 0)) as proxy,
              ThreadPoolExecutor(max_workers=1) as pool):
            proxy.settimeout(15)
            port = lease.reservation["port"]
            lease.reservation = {**lease.reservation, "port": proxy.getsockname()[1]}
            command = pool.submit(lease.run, [sys.executable, "-c", child, str(ready),
                                              str(finish), str(PROCESS_TIMEOUT)], capture_output=True)
            try:
                client, _ = proxy.accept()
                with client, socket.create_connection(("127.0.0.1", port), timeout=5) as remote:
                    with client.makefile("rb") as greeting:
                        remote.sendall(greeting.readline())
                    with remote.makefile("rb") as reply:
                        client.sendall(reply.readline())
                    wait_for(ready.exists)
                    lease.connection.close()
                # Both transports have gone away, but the child is still waiting.
                result = subprocess.run(["docker", "wait", lease.container], text=True,
                                        capture_output=True, check=True, timeout=15)
                self.assertNotEqual(result.stdout.strip(), str(stack_holder.DRAINED))
                self.assertFalse(command.done())
                with self.assertRaisesRegex(stack_lock.ClaimError, "Cannot confirm"):
                    stack_lock.reserve(self.project, "contender")
            finally:
                finish.touch()
                command.result(timeout=15)

    def test_api_port_handover_releases_only_the_original_project(self):
        replacement = self.project + "-replacement"
        with stack_lock.claim(replacement, "another suite"):
            with mock.patch.object(stack_lock, "project_for_api_url",
                                   side_effect=[self.project, replacement]):
                self.assertEqual(stack_lock.main(["reserve", "--api-url", "http://127.0.0.1:55321"]),
                                 stack_lock.FAILED)
            self.assertEqual(self.contender().returncode, 0)
            with self.assertRaisesRegex(stack_lock.StackBusy, "another suite"):
                stack_lock.claim(replacement, "contender")

    def test_exec_payload_keeps_ownership_after_client_death(self):
        network = stack_lock.docker("network", "create", self.project)
        network.check_returncode()
        self.addCleanup(stack_lock.docker, "network", "rm", network.stdout.strip())
        target = stack_lock.docker("run", "--detach", "--rm", "--network", self.project,
                                   "bash:5", "sleep", "600")
        target.check_returncode()
        target_id = target.stdout.strip()
        self.addCleanup(stack_lock.docker, "rm", "--force", target_id)
        # Stand in for psql inside this disposable container, accepting the
        # harness's SQL on stdin and completing a write after its client dies.
        setup = stack_lock.docker("exec", target_id, "sh", "-c",
                                  "printf '#!/bin/sh\\nexec sh\\n' >/usr/local/bin/psql "
                                  "&& chmod +x /usr/local/bin/psql")
        setup.check_returncode()
        with stack_lock.claim(self.project, "harness") as lease:
            clients = []
            launched = threading.Event()
            original = subprocess.Popen

            def capture_client(*args, **kwargs):
                client = original(*args, **kwargs)
                if args[0][:2] == ["docker", "exec"]:
                    clients.append(client)
                    launched.set()
                return client

            sql = "touch /ready; while [ ! -f /finish ]; do sleep .1; done; touch /wrote"
            with (mock.patch.object(test_migrations, "lease", lease, create=True),
                  mock.patch.object(test_migrations, "CONTAINER", target_id),
                  ThreadPoolExecutor(max_workers=1) as pool):
                # Expected SQL errors must still confirm the writer exited.
                self.assertEqual(test_migrations.psql_result("exit 7").returncode, 7)
                try:
                    with mock.patch.object(subprocess, "Popen", capture_client):
                        result = pool.submit(test_migrations.psql_result, sql)
                        self.assertTrue(launched.wait(60))
                    wait_for(lambda: stack_lock.docker("exec", target_id, "test", "-f", "/ready").returncode == 0)
                    clients[0].kill()
                    self.assertNotEqual(result.result(timeout=10).returncode, 0)
                    lease.connection.close()
                    with self.assertRaises(stack_lock.StackBusy):
                        stack_lock.claim(self.project, "later run")
                finally:
                    stack_lock.docker("exec", target_id, "touch", "/finish").check_returncode()
        stack_lock.docker("exec", target_id, "test", "-f", "/wrote").check_returncode()
        with stack_lock.claim(self.project, "later run"):
            pass

    def test_leaving_the_project_network_lets_it_be_removed(self):
        label = f"{stack_lock.PROJECT_LABEL}={self.project}"
        network = stack_lock.docker("network", "create", "--label", label, self.project)
        network.check_returncode()
        self.addCleanup(stack_lock.docker, "network", "rm", network.stdout.strip())
        target = stack_lock.docker("run", "--detach", "--rm", "--network", self.project, "bash:5", "sleep", "600")
        target.check_returncode()
        self.addCleanup(stack_lock.docker, "rm", "--force", target.stdout.strip())
        with stack_lock.claim(self.project, "harness") as lease:
            lease.exec_host(target.stdout.strip())
            stack_lock.docker("rm", "--force", target.stdout.strip()).check_returncode()
            # The Supabase CLI's stop prunes only networks without endpoints.
            self.assertIn("active endpoints", stack_lock.docker("network", "rm", self.project).stderr)
            lease.leave_networks()
            stack_lock.docker("network", "rm", self.project).check_returncode()
        self.assertEqual(stack_lock.docker("network", "ls", "--quiet", "--filter", f"label={label}").stdout, "")

    def test_uncertain_holder_answers_clients_instead_of_letting_them_retry(self):
        reservation = stack_lock.reserve(self.project, "lost writer")
        self.addCleanup(stack_lock.docker, "rm", "--force", reservation["container"])
        lease = stack_lock.StackLease(reservation)
        self.addCleanup(lease.connection.close)
        # A writer disappears before confirming completion.
        stack_lock.connect(reservation, command=True).close()
        wait_for(lambda: select.select([lease.connection], [], [], 0)[0], 15)
        for _ in range(2):  # Every caller can still see the notice.
            with self.assertRaisesRegex(stack_lock.ClaimError, "before confirming completion"):
                lease.run([sys.executable, "-c", "pass"])
        with (mock.patch.object(socket, "create_connection",
                                wraps=socket.create_connection) as attempts,
              self.assertRaisesRegex(stack_lock.ClaimError, "before confirming completion")):
            stack_lock.connect(reservation, command=True)
        self.assertEqual(attempts.call_count, 1)
        marker = self.work / "wrote"
        supervised = subprocess.run(
            [sys.executable, HELPER, "_supervise", sys.executable, "-c",
             "import pathlib, sys; pathlib.Path(sys.argv[1]).touch()", str(marker)],
            env={**os.environ, "PHEME_COMMAND_CLAIM": json.dumps(reservation)},
            capture_output=True, text=True, timeout=PROCESS_TIMEOUT)
        self.assertEqual(supervised.returncode, stack_lock.FAILED, supervised.stderr)
        self.assertIn("docs/MIGRATIONS.md", supervised.stderr)
        self.assertFalse(marker.exists())
        with self.assertRaisesRegex(stack_lock.StackBusy, "lost writer"):
            stack_lock.reserve(self.project, "successor")
        lease.connection.close()
        self.assertNotEqual(stack_lock.docker("wait", reservation["container"]).stdout.strip(),
                            str(stack_holder.DRAINED))
        with self.assertRaisesRegex(stack_lock.ClaimError, "Cannot confirm"):
            stack_lock.reserve(self.project, "successor")

    def test_unexpected_engine_holder_death_fails_closed(self):
        reservation = stack_lock.reserve(self.project, "interrupted run")
        container = reservation["container"]
        self.addCleanup(stack_lock.docker, "rm", container)
        with stack_lock.connect(reservation):
            self.assertEqual(stack_lock.docker("kill", container).returncode, 0)
            with self.assertRaisesRegex(stack_lock.ClaimError, "Cannot confirm"):
                stack_lock.reserve(self.project, "contender")

    def test_abandoned_reservation_expires_before_first_writer(self):
        source = Path(stack_holder.__file__).read_text()
        # Shorten just the initial handshake window in our disposable container.
        with mock.patch.object(Path, "read_text", return_value=source.replace("startup_timeout=60", "startup_timeout=1")):
            abandoned = stack_lock.reserve(self.project, "interrupted startup")
        self.assertEqual(stack_lock.docker("wait", abandoned["container"]).stdout.strip(),
                         str(stack_holder.DRAINED))
        self.assertEqual(self.contender().returncode, 0)

    def test_death_between_container_creation_and_start_is_recoverable(self):
        source = Path(stack_holder.__file__).read_text().replace("startup_timeout=60", "startup_timeout=1")
        docker = stack_lock.docker
        def interrupt_start(*args):
            if args[0] == "run":
                created = docker("create", *args[2:])
                created.check_returncode()
                self.addCleanup(docker, "rm", "--force", created.stdout.strip())
                raise InterruptedError("client exited after create")
            return docker(*args)

        with (mock.patch.object(Path, "read_text", return_value=source),
              mock.patch.object(stack_lock, "docker", interrupt_start),
              self.assertRaises(InterruptedError)):
            stack_lock.reserve(self.project, "interrupted startup")
        with (mock.patch.object(time, "time", return_value=time.time() + 61),
              self.assertRaisesRegex(stack_lock.StackBusy, "pending claim")):
            stack_lock.claim(self.project, "first retry")
        name = "pheme-verification-" + self.project
        self.assertEqual(docker("wait", name).stdout.strip(), str(stack_holder.DRAINED))
        with stack_lock.claim(self.project, "later run"):
            pass
        self.assertNotEqual(docker("inspect", name).returncode, 0)


class Targets(unittest.TestCase):
    def test_name_conflict_is_busy_before_the_holder_is_visible(self):
        conflict = subprocess.CompletedProcess(
            ["docker", "run"], 125, "", 'Conflict. The container name "/pheme-verification-test" is already in use.'
        )
        with (mock.patch.object(stack_lock, "check_existing"),
              mock.patch.object(stack_lock, "docker", return_value=conflict) as docker,
              self.assertRaisesRegex(stack_lock.StackBusy, "pending claim")):
            stack_lock.reserve("test", "simultaneous contender")
        self.assertTrue(all(call.args[0] == "run" for call in docker.call_args_list))

    def test_concurrent_sql_callers_can_all_observe_a_terminal_notice(self):
        # Both the handshake and part of a notice can arrive in the same
        # packet. The lease is shared by the harness's SQL thread pool.
        client, server = socket.socketpair()
        with client, server, mock.patch.object(socket, "create_connection", return_value=client):
            server.sendall(b"claimed\nunc")
            lease = stack_lock.StackLease({"container": "test", "token": "token", "port": 1})
            client.settimeout(1)
            with mock.patch.object(stack_lock, "run_supervisor") as launch:
                with ThreadPoolExecutor(max_workers=4) as pool:
                    attempts = [pool.submit(lease.run, ["stand-in"]) for _ in range(4)]
                    for attempt in attempts:
                        with self.assertRaisesRegex(stack_lock.ClaimError, "before confirming completion"):
                            attempt.result(timeout=2)
                launch.assert_not_called()
            self.assertTrue(select.select([client], [], [], 0)[0])

    def test_connect_retries_connections_closed_during_startup(self):
        # Docker Desktop can accept on a published port before the holder listens.
        with socket.create_server(("127.0.0.1", 0)) as server:
            def serve():
                for _ in range(2):
                    server.accept()[0].close()
                conn, _ = server.accept()
                with conn, conn.makefile("rb") as stream:
                    self.assertEqual(stream.readline(), b"token command\n")
                    conn.sendall(b"claimed\n")
                    self.assertEqual(stream.readline(), b"done\n")

            with ThreadPoolExecutor(max_workers=1) as pool:
                holder = pool.submit(serve)
                reservation = {"port": server.getsockname()[1], "token": "token"}
                with stack_lock.connect(reservation, command=True) as conn:
                    conn.sendall(b"done\n")
                holder.result(timeout=15)

    def test_supabase_failure_or_interrupt_does_not_confirm_completion(self):
        for command, code, interrupted in [(["db", "reset", "--local"], 1, False),
                                           (["stop", "--no-backup"], 0, True)]:
            with (self.subTest(command=command),
                  mock.patch.dict(os.environ, PHEME_COMMAND_CLAIM="{}"),
                  mock.patch.object(signal, "signal") as install,
                  mock.patch.object(stack_lock, "connect") as connect,
                  mock.patch.object(subprocess, "Popen") as launch):
                def wait():
                    if interrupted:
                        install.call_args.args[1](signal.SIGINT, None)
                    return code

                launch.return_value.wait.side_effect = wait
                self.assertNotEqual(stack_lock.supervise([str(test_migrations.CLI), *command]), 0)
                connect.return_value.__enter__.return_value.sendall.assert_not_called()

    def test_interrupt_propagates_after_supervisor_returns(self):
        completed = []

        def run(command):
            signal.raise_signal(signal.SIGINT)
            completed.append(command[-1])

        with (mock.patch.object(subprocess, "run", run),
              self.assertRaises(KeyboardInterrupt)):
            stack_lock.run_supervisor(["stand-in"])
        self.assertEqual(completed, ["stand-in"])
        self.assertEqual(signal.getsignal(signal.SIGINT), signal.default_int_handler)

    def test_supabase_commands_pin_the_claimed_project(self):
        client, server = socket.socketpair()
        project = test_migrations.PROJECT
        with (client, server, mock.patch.object(stack_lock, "connect", return_value=client),
              mock.patch.dict(os.environ, SUPABASE_PROJECT_ID="pheme", SUPABASE_DB_PORT="45322",
                              SUPABASE_INTERNAL_IMAGE_REGISTRY="ghcr.io"),
              mock.patch.object(subprocess, "run", return_value=subprocess.CompletedProcess(
                  [], 0, stdout="", stderr="")) as run):
            lease = stack_lock.StackLease({"container": "test", "token": "token", "project": project})
            with mock.patch.object(test_migrations, "lease", lease, create=True):
                test_migrations.cli("start")
                test_migrations.cli("db", "reset", "--local")
                test_migrations.cli("migration", "up", "--local")
            lease.run([str(test_migrations.CLI), "stop", "--no-backup"])
            self.assertEqual(run.call_count, 4)
            for call in run.call_args_list:
                env = call.kwargs["env"]
                self.assertEqual(env["SUPABASE_PROJECT_ID"], project)
                self.assertNotIn("SUPABASE_DB_PORT", env)
                self.assertEqual(env["SUPABASE_INTERNAL_IMAGE_REGISTRY"], "ghcr.io")
            self.assertEqual(run.call_args.args[0][-2:], ["--project-id", project])
            for option in ("--all", "--project-id=pheme"):
                with self.assertRaises(stack_lock.ClaimError):
                    lease.run([str(test_migrations.CLI), "stop", option])

    def fake_docker(self, output, code=0):
        script = (
            "import sys\n"
            "assert sys.argv[1:4] == ['ps', '--filter', 'publish=55321'], sys.argv\n"
            f"sys.stdout.write({output!r})\n"
            f"sys.exit({code})\n"
        )
        return (sys.executable, "-c", script)

    def test_project_lookup(self):
        url = "http://127.0.0.1:55321"
        self.assertEqual(stack_lock.project_for_api_url(url, self.fake_docker("one\n\none\n")), "one")
        for output, code in (("", 0), ("one\ntwo\n", 0), ("", 1)):
            with self.assertRaises(stack_lock.ClaimError):
                stack_lock.project_for_api_url(url, self.fake_docker(output, code))

    def test_only_local_urls_and_valid_names(self):
        for url in ("https://example.supabase.co", "http://10.0.0.5:55321", "http://127.0.0.1"):
            with self.assertRaisesRegex(stack_lock.ClaimError, "loopback"):
                stack_lock.project_for_api_url(url, ("docker-must-not-run",))
        with self.assertRaises(stack_lock.ClaimError):
            stack_lock.check_project("../escape")


if __name__ == "__main__":
    unittest.main(verbosity=2)
