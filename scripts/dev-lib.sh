# shellcheck shell=bash
# Shared helpers for scripts/start-dev.sh and scripts/stop-dev.sh. Source this
# file; do not execute it. It needs bash 3.2+ (macOS or Linux), ps and kill.
# lsof or ss is optional and enables the holder checks on ports and Next's lock.
#
# Ownership model
#   Each service (backend, frontend) is started as the leader of its own process
#   group. .dev/<service>.state records the checkout, run id, leader pid, port
#   and the leader's start time. A pid is only signalled when the recorded start
#   time still matches the live process, so a pid the OS has since reused for an
#   unrelated process is never touched. Signals go to the whole group, which
#   covers npm's and Next's descendants without looking anything up by port.
#   Nothing here ever kills "whatever listens on a port" or deletes a lock file
#   it did not create.
#
# The caller must set ROOT (checkout root) and STATE_DIR (ROOT/.dev) first.

PHEME_DEV_BACKEND_PORT="${PHEME_DEV_BACKEND_PORT:-8000}"
PHEME_DEV_FRONTEND_PORT="${PHEME_DEV_FRONTEND_PORT:-3000}"

dev_say() { printf '%s\n' "$*"; }
dev_warn() { printf '%s\n' "$*" >&2; }
dev_die() {
  printf '%s\n' "$*" >&2
  exit 1
}

dev_require_port() {
  case "$2" in
    '' | *[!0-9]*) dev_die "$1 must be a port number, got '$2'." ;;
  esac
}

service_port() {
  case "$1" in
    backend) printf '%s' "$PHEME_DEV_BACKEND_PORT" ;;
    frontend) printf '%s' "$PHEME_DEV_FRONTEND_PORT" ;;
  esac
}

# ---- process inspection -----------------------------------------------------

# Start time of a pid, whitespace-normalised. Empty when the pid does not exist.
proc_start() {
  LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null | sed 's/^ *//; s/  */ /g' || true
}

proc_pgid() {
  ps -o pgid= -p "$1" 2>/dev/null | tr -d ' ' || true
}

# True when the pid exists and is not a zombie waiting to be reaped.
proc_alive() {
  local stat
  stat="$(ps -o stat= -p "$1" 2>/dev/null | tr -d ' ')" || true
  [ -n "$stat" ] && [ "${stat#Z}" = "$stat" ]
}

# Pids of live (non-zombie) members of a process group.
group_members() {
  ps -A -o pid= -o pgid= -o stat= 2>/dev/null |
    awk -v g="$1" '$2 == g && $3 !~ /^Z/ { print $1 }' || true
}

group_alive() {
  [ -n "$(group_members "$1")" ]
}

describe_pid() {
  ps -o pid=,user=,command= -p "$1" 2>/dev/null | sed 's/^ *//' | cut -c1-140 || true
}

# ---- listeners and locks ----------------------------------------------------

have_listener_tool() {
  command -v lsof >/dev/null 2>&1 || command -v ss >/dev/null 2>&1
}

# Pids listening on a TCP port that this user can see (one per line). Both tools
# are asked and the answers merged: lsof does not report every process (it saw
# nothing of Next's server on one Linux host) and ss may be absent.
listener_pids() {
  {
    if command -v lsof >/dev/null 2>&1; then
      lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true
    fi
    if command -v ss >/dev/null 2>&1; then
      ss -Hltnp "sport = :$1" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 || true
    fi
  } | sort -u
}

# True when something accepts connections on the port, whoever started it. The
# connect probe also catches listeners owned by other users, which lsof and ss
# cannot always list.
port_busy() {
  [ -n "$(listener_pids "$1")" ] && return 0
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

# Pids that hold a file open, excluding this shell. Best effort: empty when no
# tool can see the holder.
file_holders() {
  [ -e "$1" ] || return 0
  {
    if command -v lsof >/dev/null 2>&1; then
      lsof -t -- "$1" 2>/dev/null || true
    fi
    if command -v fuser >/dev/null 2>&1; then
      fuser "$1" 2>/dev/null | tr -s ' ' '\n' | grep -E '^[0-9]+$' || true
    fi
  } | grep -vx "$$" | sort -u || true
}

# True when another process holds an advisory lock on an existing file (the kind
# Next takes). Uses flock(1) where it exists; otherwise the file's holders, and
# when neither can tell, Next itself refuses to start and the run unwinds.
lock_held() {
  [ -e "$1" ] || return 1
  if command -v flock >/dev/null 2>&1 && [ -r "$1" ]; then
    # The descriptor form runs no external command whose absence could be
    # mistaken for a held lock. It exits 1 only when the lock is taken.
    (flock -n 9) 9<"$1" 2>/dev/null && return 1
    return 0
  fi
  [ -n "$(file_holders "$1")" ]
}

# ---- state records ----------------------------------------------------------

state_file() { printf '%s/%s.state' "$STATE_DIR" "$1"; }

state_get() {
  local f
  f="$(state_file "$1")"
  [ -f "$f" ] || return 0
  sed -n "s/^$2=//p" "$f" | head -n 1
}

# state_write <service> <pid> <port> <run>. Fails when the pid has no start time
# (it already exited), because then its identity cannot be recorded.
state_write() {
  local f started
  f="$(state_file "$1")"
  started="$(proc_start "$2")"
  [ -n "$started" ] || return 1
  {
    printf 'root=%s\n' "$ROOT"
    printf 'run=%s\n' "$4"
    printf 'pid=%s\n' "$2"
    printf 'port=%s\n' "$3"
    printf 'started=%s\n' "$started"
  } >"$f.tmp.$$" && mv "$f.tmp.$$" "$f"
}

# ---- one start/stop per checkout at a time ----------------------------------

DEV_LOCK_HELD=0

dev_lock() {
  local dir="$STATE_DIR/op.lock" attempt=0 holder holder_start
  mkdir -p "$STATE_DIR"
  while ! mkdir "$dir" 2>/dev/null; do
    attempt=$((attempt + 1))
    holder="$(cat "$dir/pid" 2>/dev/null || true)"
    if [ -z "$holder" ]; then
      # The pid is written last, so its absence means the holder is still setting
      # up (or died doing so). Give it a moment before giving up.
      [ "$attempt" -le 10 ] || dev_die "Could not take ${dir}; remove it if no start or stop is running."
      sleep 0.2
      continue
    fi
    holder_start="$(cat "$dir/started" 2>/dev/null || true)"
    if proc_alive "$holder" && [ "$(proc_start "$holder")" = "$holder_start" ]; then
      dev_die "Another start or stop is already running in this checkout (pid ${holder}). Wait for it to finish."
    fi
    # The holder is gone (it crashed before cleanup). Re-read before removing so a
    # lock another invocation just took is not discarded.
    if [ "$(cat "$dir/pid" 2>/dev/null || true)" = "$holder" ]; then
      rm -rf "$dir"
    fi
  done
  proc_start "$$" >"$dir/started"
  printf '%s\n' "$$" >"$dir/pid"
  DEV_LOCK_HELD=1
}

dev_unlock() {
  if [ "$DEV_LOCK_HELD" = 1 ]; then
    rm -rf "$STATE_DIR/op.lock"
    DEV_LOCK_HELD=0
  fi
}

# ---- stopping ---------------------------------------------------------------

# Signal a verified process group and wait for it to empty. Refuses pgid <= 1
# and this script's own group.
terminate_group() {
  local g="$1"
  case "$g" in '' | *[!0-9]*) return 1 ;; esac
  [ "$g" -gt 1 ] || return 1
  [ "$g" != "$(proc_pgid $$)" ] || return 1
  kill -TERM -- "-$g" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    group_alive "$g" || return 0
    sleep 0.25
  done
  kill -KILL -- "-$g" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8; do
    group_alive "$g" || return 0
    sleep 0.25
  done
  return 1
}

# Stop one service started from this checkout. Returns 0 when nothing of ours is
# left running, 1 when processes survived SIGKILL.
#
# A live leader is signalled only if its start time matches the record and it is
# still the leader of its own group. If the leader has exited, members that
# outlived it are still ours: a group id is not reissued while any member lives.
stop_service() {
  local svc="$1" f root pid started
  f="$(state_file "$svc")"
  if [ ! -f "$f" ]; then
    dev_say "${svc}: nothing recorded for this checkout."
    return 0
  fi
  root="$(state_get "$svc" root)"
  pid="$(state_get "$svc" pid)"
  started="$(state_get "$svc" started)"
  case "$pid" in '' | *[!0-9]*)
    dev_warn "${svc}: unreadable record removed (no process signalled)."
    rm -f "$f"
    return 0
    ;;
  esac
  if [ "$root" != "$ROOT" ]; then
    dev_warn "${svc}: record was written for ${root}, not this checkout; removed without signalling pid ${pid}."
    rm -f "$f"
    return 0
  fi

  if proc_alive "$pid"; then
    if [ -z "$started" ] || [ "$(proc_start "$pid")" != "$started" ] || [ "$(proc_pgid "$pid")" != "$pid" ]; then
      dev_warn "${svc}: pid ${pid} now belongs to an unrelated process (pid reused); left running, stale record removed."
      rm -f "$f"
      return 0
    fi
  elif ! group_alive "$pid"; then
    dev_say "${svc}: already stopped; stale record removed."
    rm -f "$f"
    return 0
  fi

  if terminate_group "$pid"; then
    rm -f "$f"
    dev_say "${svc}: stopped (process group ${pid})."
    return 0
  fi
  dev_warn "${svc}: process group ${pid} did not exit after SIGKILL; record kept."
  return 1
}

# Report a port that is still busy after a stop. Never signals the holder.
note_port_holder() {
  local port="$1" pids pid
  port_busy "$port" || return 0
  pids="$(listener_pids "$port" | tr '\n' ' ')"
  dev_say "Port ${port} is in use by a process this checkout did not start; left untouched."
  for pid in $pids; do
    dev_say "  $(describe_pid "$pid")"
  done
}
