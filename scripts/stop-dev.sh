#!/usr/bin/env bash
# Stop the frontend and backend that start-dev.sh started from THIS checkout.
#
# Only process groups recorded in .dev/*.state, whose start time still matches,
# are signalled. Whatever else listens on the ports, and Next's lock file, are
# left alone. Safe to run repeatedly or when nothing is running.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE_DIR="${ROOT}/.dev"
cd "$ROOT"

# shellcheck source=scripts/dev-lib.sh
. "${ROOT}/scripts/dev-lib.sh"

dev_require_port PHEME_DEV_BACKEND_PORT "$PHEME_DEV_BACKEND_PORT"
dev_require_port PHEME_DEV_FRONTEND_PORT "$PHEME_DEV_FRONTEND_PORT"

trap dev_unlock EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

dev_lock

rc=0
for svc in frontend backend; do
  stop_service "$svc" || rc=1
done

for svc in frontend backend; do
  note_port_holder "$(service_port "$svc")"
done

if [[ "$rc" == 0 ]]; then
  echo "Stopped this checkout's dev servers."
fi
exit "$rc"
