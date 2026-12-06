#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PID_FILE="$PROJECT_ROOT/data/server.pid"
PLIST_PATH="$HOME/Library/LaunchAgents/com.localmuse.agent.plist"
DOMAIN_TARGET="gui/$(id -u)"

if launchctl print "$DOMAIN_TARGET/com.localmuse.agent" >/dev/null 2>&1; then
  launchctl bootout "$DOMAIN_TARGET/com.localmuse.agent" >/dev/null 2>&1 || true
  echo "已停止 launchd 后台服务 (com.localmuse.agent)"
elif [[ -f "$PLIST_PATH" ]]; then
  launchctl bootout "$DOMAIN_TARGET" "$PLIST_PATH" >/dev/null 2>&1 || true
fi

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in {1..10}; do
      if ! kill -0 "$PID" 2>/dev/null; then
        break
      fi
      sleep 0.3
    done
    if kill -0 "$PID" 2>/dev/null; then
      kill -9 "$PID" 2>/dev/null || true
    fi
    echo "已停止 Local Muse 进程 (PID: $PID)"
  fi
  rm -f "$PID_FILE"
fi

echo "Local Muse 已停止"
