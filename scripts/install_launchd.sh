#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$LAUNCH_AGENTS_DIR/com.localmuse.agent.plist"
PYTHON_BIN="/Library/Frameworks/Python.framework/Versions/3.11/bin/python3"
DOMAIN_TARGET="gui/$(id -u)"

mkdir -p "$PROJECT_ROOT/logs" "$PROJECT_ROOT/data" "$LAUNCH_AGENTS_DIR"

ENV_XML=""
if [[ -f "$PROJECT_ROOT/.env" ]]; then
  LOCAL_MUSE_DB_VAL="$(grep -E '^LOCAL_MUSE_DB=' "$PROJECT_ROOT/.env" | tail -n 1 | cut -d'=' -f2- || true)"
  if [[ -n "$LOCAL_MUSE_DB_VAL" ]]; then
    ENV_XML="  <key>EnvironmentVariables</key>
  <dict>
    <key>LOCAL_MUSE_DB</key>
    <string>$LOCAL_MUSE_DB_VAL</string>
  </dict>"
  fi
fi

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.localmuse.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PYTHON_BIN</string>
    <string>-m</string>
    <string>uvicorn</string>
    <string>backend.app:app</string>
    <string>--host</string>
    <string>0.0.0.0</string>
    <string>--port</string>
    <string>8765</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_ROOT</string>
$ENV_XML
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$PROJECT_ROOT/logs/launchd.out.log</string>
  <key>StandardErrorPath</key>
  <string>$PROJECT_ROOT/logs/launchd.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "$DOMAIN_TARGET" "$PLIST_PATH" >/dev/null 2>&1 || true
launchctl bootstrap "$DOMAIN_TARGET" "$PLIST_PATH"

echo "已安装并启动开机自启服务: $PLIST_PATH"
echo "访问地址: http://127.0.0.1:8765"
