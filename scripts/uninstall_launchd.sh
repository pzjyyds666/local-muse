#!/usr/bin/env bash
set -euo pipefail

PLIST_PATH="$HOME/Library/LaunchAgents/com.localmuse.agent.plist"
DOMAIN_TARGET="gui/$(id -u)"

launchctl bootout "$DOMAIN_TARGET/com.localmuse.agent" >/dev/null 2>&1 || true
if [[ -f "$PLIST_PATH" ]]; then
  launchctl bootout "$DOMAIN_TARGET" "$PLIST_PATH" >/dev/null 2>&1 || true
  rm -f "$PLIST_PATH"
  echo "已卸载并删除开机自启配置: $PLIST_PATH"
else
  echo "未找到开机自启配置文件: $PLIST_PATH"
fi
