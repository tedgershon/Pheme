#!/usr/bin/env bash
# Exercises scripts/start-dev.sh and scripts/stop-dev.sh against dummy listeners
# in throwaway checkouts. No real backend, frontend, Supabase or dependency is
# needed, and the real ports 3000/8000 are not used unless you ask for them.
#
#   bash scripts/test-dev-scripts.sh
#
# Needs bash, python3, curl, ps and pgrep. Assertions that a message names the
# process holding a port or lock run only when lsof, ss or fuser can find it.
#
# Environment:
#   PHEME_DEV_TEST_SCRIPTS  directory holding the scripts under test (default:
#                           this checkout's scripts/). Pointing it at an older
#                           copy shows which cases that copy fails.
#   PHEME_DEV_TEST_PORTS    "<frontend> <backend>" instead of two free ports.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPTS_SRC="${PHEME_DEV_TEST_SCRIPTS:-$HERE}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/pheme-dev-test.XXXXXX")"
PASS=0
FAIL=0
FAILED_NAMES=""

for tool in python3 curl pgrep ps; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "Missing required tool: $tool" >&2
    exit 2
  }
done
# Holder names need lsof or ss (ports) and lsof or fuser (files).
HAVE_PORT_TOOL=0
{ command -v lsof >/dev/null 2>&1 || command -v ss >/dev/null 2>&1; } && HAVE_PORT_TOOL=1
HAVE_FILE_TOOL=0
{ command -v lsof >/dev/null 2>&1 || command -v fuser >/dev/null 2>&1; } && HAVE_FILE_TOOL=1

free_port() {
  python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'
}
if [[ -n "${PHEME_DEV_TEST_PORTS:-}" ]]; then
  read -r FPORT BPORT <<<"$PHEME_DEV_TEST_PORTS"
else
  FPORT="$(free_port)"
  BPORT="$(free_port)"
fi

# --- stubs -------------------------------------------------------------------

mkdir -p "$TMP/bin"
cat >"$TMP/stub_server.py" <<'PY'
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, mode = int(sys.argv[1]), sys.argv[2]


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        status, body = 200, b"ok"
        if mode == "backend":
            body = b'{"status":"ok","service":"pheme-api"}'
        elif mode == "foreign":
            body = b"foreign"
        elif mode == "unready":
            status = 503
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
PY

# A stand-in for `.venv/bin/python -m uvicorn main:app --host H --port P` and for
# `npm run dev -- --hostname H --port P`. It runs the server as a child instead
# of exec'ing it, as npm and Next do, so signalling only the leader would orphan it.
cat >"$TMP/stub_launcher.sh" <<SH
#!/bin/sh
mode="\$1"; shift
port=""
while [ \$# -gt 0 ]; do
  case "\$1" in --port) port="\$2"; shift ;; esac
  shift
done
[ "\$mode" = exit ] && { echo "stub exiting with an error" >&2; exit 3; }
python3 "$TMP/stub_server.py" "\$port" "\$mode"
SH
chmod +x "$TMP/stub_launcher.sh"
cat >"$TMP/bin/npm" <<SH
#!/bin/sh
exec "$TMP/stub_launcher.sh" "\${STUB_FRONTEND_MODE:-frontend}" "\$@"
SH
chmod +x "$TMP/bin/npm"
export PATH="$TMP/bin:$PATH"

# --- helpers -----------------------------------------------------------------

BG_PIDS=""
cleanup() {
  local p
  for p in $BG_PIDS; do kill "$p" 2>/dev/null || true; done
  pkill -f "$TMP/" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

new_checkout() {
  local d="$TMP/$1"
  mkdir -p "$d/scripts" "$d/backend" "$d/frontend" "$d/.venv/bin" "$d/.dev"
  cp "$SCRIPTS_SRC"/start-dev.sh "$SCRIPTS_SRC"/stop-dev.sh "$d/scripts/"
  [[ -f "$SCRIPTS_SRC/dev-lib.sh" ]] && cp "$SCRIPTS_SRC/dev-lib.sh" "$d/scripts/"
  cat >"$d/.venv/bin/python" <<SH
#!/bin/sh
exec "$TMP/stub_launcher.sh" "\${STUB_BACKEND_MODE:-backend}" "\$@"
SH
  chmod +x "$d/.venv/bin/python"
  printf '%s' "$d"
}

# macOS has no timeout(1) unless coreutils is installed; run unbounded there.
TIMEOUT=""
if command -v timeout >/dev/null 2>&1; then
  TIMEOUT="timeout 90"
elif command -v gtimeout >/dev/null 2>&1; then
  TIMEOUT="gtimeout 90"
fi

# run <checkout> <script> [VAR=value...]: sets OUT and RC.
run() {
  local d="$1" script="$2"
  shift 2
  OUT="$(cd "$d" && env PHEME_DEV_FRONTEND_PORT="$FPORT" PHEME_DEV_BACKEND_PORT="$BPORT" \
    PHEME_DEV_READY_TIMEOUT="${READY_TIMEOUT:-20}" "$@" $TIMEOUT bash "scripts/$script" 2>&1 </dev/null)"
  RC=$?
}

start() { run "$@"; }
stop() { run "$1" stop-dev.sh "${@:2}"; }

answers() { # <port> <substring>
  [[ "$(curl -s --max-time 3 "http://127.0.0.1:$1/" 2>/dev/null)" == *"$2"* ]]
}
port_closed() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# Live processes whose command line contains the text (zombies excluded).
count_procs() {
  # The pattern travels in the environment so awk's own command line does not match.
  ps -A -o stat= -o args= | PAT="$1" awk '$1 !~ /^Z/ && index($0, ENVIRON["PAT"]) { n++ } END { print n + 0 }'
}

foreign_listener() { # <port> sets FOREIGN_PID
  python3 "$TMP/stub_server.py" "$1" foreign >/dev/null 2>&1 &
  FOREIGN_PID=$!
  BG_PIDS="$BG_PIDS $FOREIGN_PID"
  for _ in $(seq 1 40); do
    answers "$1" foreign && return 0
    sleep 0.1
  done
  echo "could not start the foreign listener on $1" >&2
  return 1
}
alive() { kill -0 "$1" 2>/dev/null && [[ "$(ps -o stat= -p "$1" | tr -d ' ')" != Z* ]]; }

ok() {
  PASS=$((PASS + 1))
  echo "  ok    $1"
}
bad() {
  FAIL=$((FAIL + 1))
  FAILED_NAMES="$FAILED_NAMES"$'\n'"  $CASE: $1"
  echo "  FAIL  $1"
}
check() { # <description> <command...>
  local desc="$1"
  shift
  if "$@"; then ok "$desc"; else bad "$desc"; fi
}
out_has() { [[ "$OUT" == *"$1"* ]]; }
state_file_for() { printf '%s/.dev/%s.state' "$1" "$2"; }
no_state() { [[ ! -e "$1/.dev/backend.state" && ! -e "$1/.dev/frontend.state" && ! -e "$1/.dev/backend.pid" && ! -e "$1/.dev/frontend.pid" ]]; }
nothing_running() { port_closed "$FPORT" && port_closed "$BPORT" && [[ "$(count_procs "$TMP/stub_server.py")" == 0 ]]; }
show_out() { echo "$OUT" | sed 's/^/        | /'; }

reset_world() {
  pkill -f "$TMP/stub_server.py" 2>/dev/null || true
  sleep 0.3
}

# --- cases -------------------------------------------------------------------

case_normal() {
  CASE="normal start and stop"
  echo "$CASE"
  local d
  d="$(new_checkout normal)"
  start "$d" start-dev.sh
  check "start succeeds" [ "$RC" = 0 ]
  check "backend answers as pheme-api" answers "$BPORT" pheme-api
  check "frontend answers" answers "$FPORT" ok
  check "both services have a state record" bash -c "[[ -f '$(state_file_for "$d" backend)' && -f '$(state_file_for "$d" frontend)' ]]"
  check "state record names the checkout" grep -q "^root=$d\$" "$(state_file_for "$d" backend)"
  check "one stub process per service" [ "$(count_procs "$TMP/stub_server.py")" = 2 ]
  stop "$d"
  check "stop succeeds" [ "$RC" = 0 ]
  check "ports are closed and no process remains" nothing_running
  check "state records are gone" no_state "$d"
  stop "$d"
  check "second stop succeeds" [ "$RC" = 0 ]
  check "second stop reports nothing recorded" out_has "nothing recorded"
  [[ "$FAIL" == 0 ]] || show_out
}

case_foreign_listener() {
  local which="$1" port other
  if [[ "$which" == frontend ]]; then
    port="$FPORT"
    other="$BPORT"
  else
    port="$BPORT"
    other="$FPORT"
  fi
  CASE="occupied $which port survives start and stop"
  echo "$CASE"
  local d
  d="$(new_checkout "foreign-$which")"
  foreign_listener "$port" || return
  local fp="$FOREIGN_PID"
  start "$d" start-dev.sh
  check "start fails" [ "$RC" != 0 ]
  check "message names the busy port" out_has "port ${port}"
  [[ "$HAVE_PORT_TOOL" == 0 ]] || check "message names the holder's pid" out_has "$fp"
  check "foreign listener is still alive" alive "$fp"
  check "foreign listener still answers" answers "$port" foreign
  check "nothing was started on the other port" port_closed "$other"
  check "no stub service process" [ "$(count_procs "$TMP/stub_launcher.sh")" = 0 ]
  stop "$d"
  check "stop succeeds with nothing recorded" [ "$RC" = 0 ]
  check "foreign listener survives stop" alive "$fp"
  check "foreign listener still answers after stop" answers "$port" foreign
  check "stop says it left the port alone" out_has "left untouched"
  kill "$fp" 2>/dev/null
  reset_world
  [[ "$FAIL" == 0 ]] || show_out
}

case_foreign_lock() {
  CASE="foreign Next lock"
  echo "$CASE"
  local d lock holder
  d="$(new_checkout lock)"
  mkdir -p "$d/frontend/.next/dev"
  lock="$d/frontend/.next/dev/lock"
  python3 -c '
import fcntl, sys, time
f = open(sys.argv[1], "w")
fcntl.flock(f, fcntl.LOCK_EX)
print("held", flush=True)
time.sleep(600)
' "$lock" >"$TMP/lock-holder.out" &
  holder=$!
  BG_PIDS="$BG_PIDS $holder"
  for _ in $(seq 1 40); do
    grep -q held "$TMP/lock-holder.out" 2>/dev/null && break
    sleep 0.1
  done
  start "$d" start-dev.sh
  check "start fails" [ "$RC" != 0 ]
  check "message names the lock" out_has "dev lock"
  [[ "$HAVE_FILE_TOOL" == 0 ]] || check "message names the holder" out_has "$holder"
  check "lock file was not removed" [ -e "$lock" ]
  check "lock holder is still alive" alive "$holder"
  check "nothing was started" nothing_running
  kill "$holder" 2>/dev/null
  sleep 0.2
  start "$d" start-dev.sh
  check "start succeeds once the lock is free" [ "$RC" = 0 ]
  [[ "$RC" == 0 ]] || show_out
  check "an unheld lock file is left in place" [ -e "$lock" ]
  stop "$d"
  check "stop succeeds" [ "$RC" = 0 ]
  check "an unheld lock file survives stop" [ -e "$lock" ]
  [[ "$FAIL" == 0 ]] || show_out
}

case_pid_reuse() {
  CASE="reused or stale pids are never signalled"
  echo "$CASE"
  local d bystander
  d="$(new_checkout reuse)"
  sleep 300 &
  bystander=$!
  BG_PIDS="$BG_PIDS $bystander"
  # A record for a pid that now belongs to an unrelated process: start time differs.
  printf 'root=%s\nrun=old\npid=%s\nport=%s\nstarted=Mon Jan  1 00:00:00 2001\n' "$d" "$bystander" "$BPORT" >"$(state_file_for "$d" backend)"
  stop "$d"
  check "stop succeeds" [ "$RC" = 0 ]
  check "unrelated process with the recorded pid survives" alive "$bystander"
  check "stop explains the pid was reused" out_has "reused"
  check "the stale record is removed" no_state "$d"

  # A record whose process is gone.
  printf 'root=%s\nrun=old\npid=%s\nport=%s\nstarted=Mon Jan  1 00:00:00 2001\n' "$d" 999999 "$FPORT" >"$(state_file_for "$d" frontend)"
  stop "$d"
  check "stop succeeds for a dead pid" [ "$RC" = 0 ]
  check "dead pid is reported as already stopped" out_has "already stopped"
  check "its record is removed" no_state "$d"

  # A record copied from another checkout.
  printf 'root=%s\nrun=old\npid=%s\nport=%s\nstarted=%s\n' "/somewhere/else" "$bystander" "$BPORT" "$(LC_ALL=C ps -o lstart= -p "$bystander" | sed 's/^ *//; s/  */ /g')" >"$(state_file_for "$d" backend)"
  stop "$d"
  check "another checkout's record is not acted on" alive "$bystander"
  check "stop says the record belongs elsewhere" out_has "not this checkout"

  # A record that even matches the start time is only honoured for a group leader.
  printf 'root=%s\nrun=old\npid=%s\nport=%s\nstarted=%s\n' "$d" "$bystander" "$BPORT" "$(LC_ALL=C ps -o lstart= -p "$bystander" | sed 's/^ *//; s/  */ /g')" >"$(state_file_for "$d" backend)"
  stop "$d"
  check "a matching start time without group leadership is not signalled" alive "$bystander"
  kill "$bystander" 2>/dev/null
  [[ "$FAIL" == 0 ]] || show_out
}

case_partial_exit() {
  CASE="a service that exits at startup leaves no orphan"
  echo "$CASE"
  local d
  d="$(new_checkout partial-exit)"
  start "$d" start-dev.sh STUB_FRONTEND_MODE=exit
  check "start fails" [ "$RC" != 0 ]
  check "message names the frontend" out_has "frontend"
  check "message includes its log" out_has "stub exiting"
  check "the backend that started first was stopped" port_closed "$BPORT"
  check "no stub process remains" nothing_running
  check "state records are gone" no_state "$d"
  [[ "$FAIL" == 0 ]] || show_out
}

case_partial_timeout() {
  local svc="$1" modevar other
  CASE="$svc that never becomes ready is reported and unwound"
  echo "$CASE"
  local d t0 t1
  d="$(new_checkout "timeout-$svc")"
  if [[ "$svc" == backend ]]; then modevar=STUB_BACKEND_MODE; else modevar=STUB_FRONTEND_MODE; fi
  t0=$(date +%s)
  READY_TIMEOUT=4 start "$d" start-dev.sh "$modevar=unready"
  t1=$(date +%s)
  check "start fails" [ "$RC" != 0 ]
  check "diagnostic names the $svc" out_has "$svc:"
  check "diagnostic gives the timeout" out_has "within 4s"
  check "failure is bounded" [ $((t1 - t0)) -lt 20 ]
  check "both services were stopped" nothing_running
  check "state records are gone" no_state "$d"
  [[ "$FAIL" == 0 ]] || show_out
}

case_two_checkouts() {
  CASE="a second checkout does not disturb the first"
  echo "$CASE"
  local a b
  a="$(new_checkout first)"
  b="$(new_checkout second)"
  start "$a" start-dev.sh
  check "first checkout starts" [ "$RC" = 0 ]
  start "$b" start-dev.sh
  check "second checkout's start fails" [ "$RC" != 0 ]
  check "it says the port is in use" out_has "already in use"
  check "first checkout's backend still answers" answers "$BPORT" pheme-api
  check "first checkout's frontend still answers" answers "$FPORT" ok
  stop "$b"
  check "second checkout's stop succeeds" [ "$RC" = 0 ]
  check "second checkout's stop leaves the first running" answers "$BPORT" pheme-api
  check "first checkout's frontend survives it too" answers "$FPORT" ok
  stop "$a"
  check "first checkout's stop succeeds" [ "$RC" = 0 ]
  check "everything is stopped" nothing_running
  [[ "$FAIL" == 0 ]] || show_out
}

case_restart() {
  CASE="starting again replaces this checkout's own servers"
  echo "$CASE"
  local d before after
  d="$(new_checkout restart)"
  start "$d" start-dev.sh
  before="$(sed -n 's/^pid=//p' "$(state_file_for "$d" backend)")"
  start "$d" start-dev.sh
  after="$(sed -n 's/^pid=//p' "$(state_file_for "$d" backend)")"
  check "second start succeeds" [ "$RC" = 0 ]
  check "the backend was replaced" [ "$before" != "$after" ]
  check "exactly one process per service" [ "$(count_procs "$TMP/stub_server.py")" = 2 ]
  stop "$d"
  check "stop leaves nothing" nothing_running
  [[ "$FAIL" == 0 ]] || show_out
}

case_orphan_after_leader_dies() {
  CASE="stop removes members that outlived a killed leader"
  echo "$CASE"
  local d leader
  d="$(new_checkout orphan)"
  start "$d" start-dev.sh
  leader="$(sed -n 's/^pid=//p' "$(state_file_for "$d" frontend)")"
  kill -9 "$leader"
  sleep 0.3
  check "the server outlived its leader" answers "$FPORT" ok
  stop "$d"
  check "stop succeeds" [ "$RC" = 0 ]
  check "the orphaned server was stopped" nothing_running
  check "state records are gone" no_state "$d"
  [[ "$FAIL" == 0 ]] || show_out
}

case_operation_lock() {
  CASE="concurrent start or stop in one checkout is refused"
  echo "$CASE"
  local d holder started
  d="$(new_checkout oplock)"
  sleep 300 &
  holder=$!
  BG_PIDS="$BG_PIDS $holder"
  started="$(LC_ALL=C ps -o lstart= -p "$holder" | sed 's/^ *//; s/  */ /g')"
  mkdir -p "$d/.dev/op.lock"
  printf '%s\n' "$holder" >"$d/.dev/op.lock/pid"
  printf '%s\n' "$started" >"$d/.dev/op.lock/started"
  start "$d" start-dev.sh
  check "start is refused while a live operation holds the lock" [ "$RC" != 0 ]
  check "message says another start or stop is running" out_has "Another start or stop"
  check "nothing was started" nothing_running
  printf '999999\n' >"$d/.dev/op.lock/pid"
  start "$d" start-dev.sh
  check "a lock left by a dead process is reclaimed" [ "$RC" = 0 ]
  stop "$d"
  kill "$holder" 2>/dev/null
  [[ "$FAIL" == 0 ]] || show_out
}

case_interrupted_start() {
  CASE="a start that is terminated midway unwinds what it started"
  echo "$CASE"
  local d pid
  d="$(new_checkout interrupted)"
  (cd "$d" && exec env PHEME_DEV_FRONTEND_PORT="$FPORT" PHEME_DEV_BACKEND_PORT="$BPORT" \
    PHEME_DEV_READY_TIMEOUT=60 STUB_BACKEND_MODE=unready bash scripts/start-dev.sh >"$TMP/interrupted.out" 2>&1 </dev/null) &
  pid=$!
  BG_PIDS="$BG_PIDS $pid"
  for _ in $(seq 1 60); do
    grep -q "Waiting up to" "$TMP/interrupted.out" 2>/dev/null && break
    sleep 0.2
  done
  check "both services were running while waiting" [ "$(count_procs "$TMP/stub_server.py")" = 2 ]
  kill -TERM "$pid"
  for _ in $(seq 1 60); do
    alive "$pid" || break
    sleep 0.2
  done
  check "the start script exited" bash -c "! kill -0 $pid 2>/dev/null"
  check "both services were stopped" nothing_running
  check "state records are gone" no_state "$d"
  check "the operation lock was released" [ ! -e "$d/.dev/op.lock" ]
  OUT="$(cat "$TMP/interrupted.out")"
  [[ "$FAIL" == 0 ]] || show_out
}

CASES="${*:-normal foreign_frontend foreign_backend lock reuse exit timeout_backend timeout_frontend two restart orphan oplock interrupted}"
for c in $CASES; do
  before=$FAIL
  reset_world
  case "$c" in
    normal) case_normal ;;
    foreign_frontend) case_foreign_listener frontend ;;
    foreign_backend) case_foreign_listener backend ;;
    lock) case_foreign_lock ;;
    reuse) case_pid_reuse ;;
    exit) case_partial_exit ;;
    timeout_backend) case_partial_timeout backend ;;
    timeout_frontend) case_partial_timeout frontend ;;
    two) case_two_checkouts ;;
    restart) case_restart ;;
    orphan) case_orphan_after_leader_dies ;;
    oplock) case_operation_lock ;;
    interrupted) case_interrupted_start ;;
    *) echo "unknown case: $c" >&2 ;;
  esac
  _=$before
done

echo
echo "${PASS} passed, ${FAIL} failed"
if [[ "$FAIL" != 0 ]]; then
  echo "Failed checks:${FAILED_NAMES}"
  exit 1
fi
