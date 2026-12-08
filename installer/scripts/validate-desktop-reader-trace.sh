#!/usr/bin/env bash
set -euo pipefail

APP=${1:?usage: validate-desktop-reader-trace.sh <app> <epub|pdf> <db-path> <source-path> [cold|warm]}
KIND=${2:?usage: validate-desktop-reader-trace.sh <app> <epub|pdf> <db-path> <source-path> [cold|warm]}
DB_PATH=${3:?usage: validate-desktop-reader-trace.sh <app> <epub|pdf> <db-path> <source-path> [cold|warm]}
SOURCE_PATH=${4:?usage: validate-desktop-reader-trace.sh <app> <epub|pdf> <db-path> <source-path> [cold|warm]}
MODE=${5:-cold}
case "$KIND" in epub) READY='reader frame ready' ;; pdf) READY='first page frame ready' ;; *) echo "kind must be epub or pdf" >&2; exit 2 ;; esac

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP=$(realpath "$APP")
SEED_JSON=$(deno run --allow-all "$ROOT/deno/scripts/seed-reader-smoke.ts" "$DB_PATH" "$SOURCE_PATH")
SMOKE_ID=$(printf '%s' "$SEED_JSON" | sed -n 's/.*"item_id":\([0-9][0-9]*\).*/\1/p')
if [[ -z "$SMOKE_ID" ]]; then
  echo "failed to seed reader smoke item: $SEED_JSON" >&2
  exit 1
fi

PROFILE=$(mktemp -d)
LOG="$PROFILE/launch.log"
cleanup() {
  if [[ -n "${APP_PID:-}" ]]; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -rf "$PROFILE"
}
trap cleanup EXIT
XDG_CACHE_HOME="$PROFILE/cache" XDG_DATA_HOME="$PROFILE/data" XDG_CONFIG_HOME="$PROFILE/config" \
  LIBRARY_DB_PATH="$DB_PATH" LIBRARY_SMOKE_ITEM_ID="$SMOKE_ID" \
  LIBRARY_SMOKE_PREWARM=$([[ "$MODE" == warm ]] && echo 1 || echo 0) \
  LIBRARY_PERFORMANCE_TRACE=1 "$APP" >"$LOG" 2>&1 &
APP_PID=$!
for _ in $(seq 1 160); do
  PORT=$(sed -nE 's#.*http://localhost:([0-9]+).*#\1#p' "$LOG" | head -1 || true)
  if [[ -n "${PORT:-}" ]]; then
    TRACE=$(curl -fsS "http://localhost:$PORT/api/diagnostics/performance" 2>/dev/null || true)
    if grep -q "${KIND}.*${READY}" <<<"$TRACE"; then
      echo "Packaged $KIND reader rendered successfully (item $SMOKE_ID)"
      exit 0
    fi
  fi
  sleep 0.25
done
cat "$LOG" >&2
exit 1
