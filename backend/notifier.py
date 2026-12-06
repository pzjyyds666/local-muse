"""macOS native notification helper using osascript."""

from __future__ import annotations

import subprocess


def _escape_applescript(text: str) -> str:
    cleaned = text.replace("\r\n", " ").replace("\n", " ").replace("\r", " ")
    return cleaned.replace("\\", "\\\\").replace('"', '\\"')


def send_macos_notification(title: str, message: str, enabled: bool = True) -> bool:
    """Send a macOS notification via osascript. Never raises on failure."""
    if not enabled:
        return False

    try:
        safe_title = _escape_applescript((title or "Muse").strip() or "Muse")
        safe_message = _escape_applescript((message or "").strip())
        if not safe_message:
            return False
        script = f'display notification "{safe_message}" with title "{safe_title}"'
        proc = subprocess.run(
            ["osascript", "-e", script],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False
