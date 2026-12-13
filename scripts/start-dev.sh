#!/usr/bin/env bash
# Start frontend + backend for local testing (run from YOUR machine / WSL terminal).
#
# Starts only what this checkout owns. A port or Next lock held by anything else
# makes this fail without touching it. If startup does not finish, the services
# started here are stopped again. See scripts/dev-lib.sh for the ownership model.
#
# Optional environment:
#   PHEME_DEV_BACKEND_PORT    default 8000
#   PHEME_DEV_FRONTEND_PORT   default 3000
#   PHEME_DEV_READY_TIMEOUT   seconds to wait for both apps, default 90
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE_DIR="${ROOT}/.dev"
cd "$ROOT"

# shellcheck source=scripts/dev-lib.sh
. "${ROOT}/scripts/dev-lib.sh"

READY_TIMEOUT="${PHEME_DEV_READY_TIMEOUT:-90}"
dev_require_port PHEME_DEV_BACKEND_PORT "$PHEME_DEV_BACKEND_PORT"
dev_require_port PHEME_DEV_FRONTEND_PORT "$PHEME_DEV_FRONTEND_PORT"
dev_require_port PHEME_DEV_READY_TIMEOUT "$READY_TIMEOUT"

BACKEND_PORT="$PHEME_DEV_BACKEND_PORT"
FRONTEND_PORT="$PHEME_DEV_FRONTEND_PORT"
RUN_ID="$(date +%s)-$$"
# Next takes an advisory lock on this file. It is never deleted here: removing it
# would let a second server lock a new file while the first still holds the old one.
NEXT_LOCK="${ROOT}/frontend/${NEXT_DIST_DIR:-.next}/dev/lock"

PY="${ROOT}/.venv/bin/python"
if [[ ! -x "$PY" ]]; then
  echo "Missing ${PY}. Create it with:"
  echo "  cd ${ROOT} && python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt"
  exit 1
fi
command -v curl >/dev/null 2>&1 || dev_die "curl is required to check that the servers answer."

SPAWNED=""
STARTED_OK=0

tail_log() {
  if [[ -s "${STATE_DIR}/$1.log" ]]; then
    echo "--- last lines of ${STATE_DIR}/$1.log ---" >&2
    tail -n 30 "${STATE_DIR}/$1.log" >&2 || true
    echo "---" >&2
  fi
}

unwind() {
  local svc
  for svc in $SPAWNED; do
    stop_service "$svc" >&2 || true
  done
  SPAWNED=""
}

on_exit() {
  local rc=$?
  trap - EXIT
  if [[ "$STARTED_OK" != 1 ]]; then
    unwind
  fi
  dev_unlock
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

fail_start() {
  # $1 = service that failed, $2 = what went wrong
  echo "dev start failed: $1: $2" >&2
  tail_log "$1"
  echo "Services started by this run are being stopped." >&2
  exit 1
}

dev_lock

# Replace this checkout's own previous run, after checking it is really ours.
for svc in frontend backend; do
  if [[ -f "$(state_file "$svc")" ]]; then
    stop_service "$svc" || dev_die "Could not stop this checkout's previous ${svc}; nothing new was started."
  fi
done

# Refuse to start over anything this checkout did not start.
problems=""
for svc in backend frontend; do
  port="$(service_port "$svc")"
  if port_busy "$port"; then
    problems="${problems}  ${svc} port ${port} is already in use"
    pids="$(listener_pids "$port" | tr '\n' ' ')"
    if [[ -n "$pids" ]]; then
      problems="${problems} by:"$'\n'
      for pid in $pids; do
        problems="${problems}      $(describe_pid "$pid")"$'\n'
      done
    else
      problems="${problems} (holder not visible to this user)"$'\n'
    fi
  fi
done
if lock_held "$NEXT_LOCK"; then
  problems="${problems}  Next's dev lock ${NEXT_LOCK} is held by another process"
  lock_pids="$(file_holders "$NEXT_LOCK")"
  if [[ -n "$lock_pids" ]]; then
    problems="${problems}:"$'\n'
    for pid in $lock_pids; do
      problems="${problems}      $(describe_pid "$pid")"$'\n'
    done
  else
    problems="${problems} (holder not visible to this user)"$'\n'
  fi
fi
if [[ -n "$problems" ]]; then
  {
    echo "Refusing to start: something this checkout did not start is in the way."
    printf '%s' "$problems"
    echo "Nothing was stopped or removed. Stop the other process yourself, or set"
    echo "PHEME_DEV_BACKEND_PORT / PHEME_DEV_FRONTEND_PORT to use different ports."
    if compgen -G "${STATE_DIR}/*.pid" >/dev/null; then
      echo "Note: ${STATE_DIR} has *.pid files from an older version of this script. Those"
      echo "servers cannot be verified as yours; stop them manually and delete the files."
    fi
  } >&2
  exit 1
fi

# Job control gives each service its own process group, so one signal can reach a
# service and everything it spawned. Redirecting stdin stops background jobs from
# stopping on terminal reads.
set -m

spawn_service() {
  # spawn_service <name> <port> <dir> <command...>
  local name="$1" port="$2" dir="$3" pid
  shift 3
  (cd "$dir" && exec "$@") </dev/null >"${STATE_DIR}/${name}.log" 2>&1 &
  pid=$!
  disown "$pid" 2>/dev/null || true
  SPAWNED="${SPAWNED} ${name}"
  if ! state_write "$name" "$pid" "$port" "$RUN_ID"; then
    # Already gone, so there is no identity to record and nothing left to stop.
    SPAWNED="${SPAWNED% "$name"}"
    fail_start "$name" "exited immediately (pid ${pid})"
  fi
}

echo "Starting backend on 0.0.0.0:${BACKEND_PORT} ..."
spawn_service backend "$BACKEND_PORT" "${ROOT}/backend" \
  "$PY" -m uvicorn main:app --host 0.0.0.0 --port "$BACKEND_PORT"

echo "Starting frontend on 0.0.0.0:${FRONTEND_PORT} ..."
spawn_service frontend "$FRONTEND_PORT" "${ROOT}/frontend" \
  npm run dev -- --hostname 0.0.0.0 --port "$FRONTEND_PORT"

BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}/"
# /sign-in is the one page the app's proxy serves without Supabase configured, so
# a 2xx/3xx there means Next is compiling and serving, whatever the environment.
FRONTEND_URL="http://127.0.0.1:${FRONTEND_PORT}/sign-in"

probe_backend() {
  local body
  body="$(curl -sS --max-time 5 "$BACKEND_URL" 2>&1)" || {
    BACKEND_LAST="no answer"
    return 1
  }
  case "$body" in
    *pheme-api*) return 0 ;;
  esac
  BACKEND_LAST="answered, but not as pheme-api"
  return 1
}

probe_frontend() {
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$FRONTEND_URL" 2>/dev/null)" || code="000"
  case "$code" in
    2?? | 3??) return 0 ;;
  esac
  FRONTEND_LAST="HTTP ${code}"
  return 1
}

echo "Waiting up to ${READY_TIMEOUT}s for both servers to answer ..."
deadline=$(($(date +%s) + READY_TIMEOUT))
backend_ready=0
frontend_ready=0
BACKEND_LAST="no answer"
FRONTEND_LAST="no answer"
while :; do
  for svc in backend frontend; do
    if ! proc_alive "$(state_get "$svc" pid)"; then
      fail_start "$svc" "exited before it was ready"
    fi
  done
  [[ "$backend_ready" == 1 ]] || { probe_backend && backend_ready=1; } || true
  [[ "$frontend_ready" == 1 ]] || { probe_frontend && frontend_ready=1; } || true
  if [[ "$backend_ready" == 1 && "$frontend_ready" == 1 ]]; then
    break
  fi
  if (($(date +%s) >= deadline)); then
    if [[ "$backend_ready" != 1 ]]; then
      fail_start backend "GET ${BACKEND_URL} did not return pheme-api within ${READY_TIMEOUT}s (${BACKEND_LAST})"
    fi
    fail_start frontend "GET ${FRONTEND_URL} did not return 2xx/3xx within ${READY_TIMEOUT}s (${FRONTEND_LAST})"
  fi
  sleep 0.5
done

# The answers must come from the processes started above, not from something
# that grabbed the port in the meantime. Skipped without lsof or ss.
for svc in backend frontend; do
  leader="$(state_get "$svc" pid)"
  for pid in $(listener_pids "$(service_port "$svc")"); do
    if [[ "$(proc_pgid "$pid")" != "$leader" ]]; then
      fail_start "$svc" "port $(service_port "$svc") is answered by pid ${pid}, which this run did not start: $(describe_pid "$pid")"
    fi
  done
done

STARTED_OK=1

echo ""
echo "Both servers are running."
echo "  Frontend: http://127.0.0.1:${FRONTEND_PORT}   (Windows browser: try http://localhost:${FRONTEND_PORT})"
echo "  Backend:  http://127.0.0.1:${BACKEND_PORT}"
echo "  Logs:     ${STATE_DIR}/frontend.log  ${STATE_DIR}/backend.log"
echo "  Stop:     npm run dev:stop"
echo ""
