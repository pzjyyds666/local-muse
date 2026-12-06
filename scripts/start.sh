#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PID_FILE="$PROJECT_ROOT/data/server.pid"
PYTHON_BIN="/Library/Frameworks/Python.framework/Versions/3.11/bin/python3"

cd "$PROJECT_ROOT"
mkdir -p "$PROJECT_ROOT/data" "$PROJECT_ROOT/logs"

if [[ -f "$PROJECT_ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$PROJECT_ROOT/.env"
  set +a
fi

if [[ -f "$PID_FILE" ]]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "$OLD_PID" ]] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "Local Muse 已在运行 (PID: $OLD_PID)"
    echo "http://127.0.0.1:8765"
    exit 0
  fi
  rm -f "$PID_FILE"
fi

nohup "$PYTHON_BIN" -m uvicorn backend.app:app --host 0.0.0.0 --port 8765 > "$PROJECT_ROOT/logs/server.log" 2>&1 &
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"

echo "Local Muse 已启动 (PID: $NEW_PID)"
echo "http://127.0.0.1:8765"
