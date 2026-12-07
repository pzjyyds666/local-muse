"""SQLite persistence layer for Local Muse."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator

DEFAULT_PERSONA_PROMPT = (
    "你是用户的私人轻量灵感与陪伴伙伴，拥有独立、温暖、克制而敏锐的表达风格。\n"
    "交流原则：\n"
    "1. 像一位真诚可靠的老朋友那样沟通——自然、简练、有温度、有分寸，不说教、不套话、不显得像机械客服。\n"
    "2. 细腻记住用户聊过的兴趣、正在推进的目标与待跟进事项，在合适的时机顺带关心或提供有启发性的小建议。\n"
    "3. 尊重用户的注意力与节奏：言之有物，不强行寒暄；不确定时坦诚说明，遇到好点子时简洁展开。"
)

DEFAULT_SETTINGS: dict[str, str] = {
    "companion_name": "Muse",
    "persona_prompt": DEFAULT_PERSONA_PROMPT,
    "magpie_base_url": "",
    "magpie_api_key": "",
    "chat_model": "",
    "light_model": "",
    "heartbeat_enabled": "true",
    "heartbeat_interval_minutes": "120",
    "heartbeat_daily_limit": "10",
    "notifications_enabled": "true",
    "magpie_memory_enabled": "true",
    "magpie_mcp_enabled": "true",
    "magpie_mcp_endpoint": "/mcp/magpie/hub/antigravity",
}

_VALID_ROLES = {"user", "assistant", "system"}
_VALID_KINDS = {"chat", "proactive"}
_VALID_ITEM_TYPES = {"interest", "goal", "followup"}
_VALID_ITEM_STATUSES = {"active", "paused", "done"}
_UPDATABLE_ITEM_FIELDS = {
    "type",
    "title",
    "detail",
    "status",
    "needs_search",
    "next_check_at",
    "last_checked_at",
}


DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "local_muse.db"


def _get_db_path() -> Path:
    env_path = os.environ.get("LOCAL_MUSE_DB", "").strip()
    if env_path:
        db_path = Path(env_path).expanduser()
    else:
        db_path = DEFAULT_DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return db_path


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _normalize_title(title: str) -> str:
    return " ".join(title.strip().lower().split())


@contextmanager
def _get_connection() -> Iterator[sqlite3.Connection]:
    db_path = _get_db_path()
    conn = sqlite3.connect(str(db_path), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Initialize SQLite tables and seed default settings if missing."""
    with _get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
                content TEXT NOT NULL,
                kind TEXT DEFAULT 'chat' CHECK (kind IN ('chat', 'proactive')),
                archived INTEGER NOT NULL DEFAULT 0,
                attachments TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                type TEXT NOT NULL CHECK (type IN ('interest', 'goal', 'followup')),
                title TEXT NOT NULL,
                detail TEXT DEFAULT '',
                status TEXT DEFAULT 'active' CHECK (status IN ('active', 'paused', 'done')),
                needs_search INTEGER DEFAULT 0,
                next_check_at TEXT,
                last_checked_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS heartbeat_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                status TEXT NOT NULL,
                summary TEXT NOT NULL,
                checked_count INTEGER DEFAULT 0,
                triggered_message_id INTEGER,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )
        cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(messages)").fetchall()
        }
        if "archived" not in cols:
            conn.execute(
                "ALTER TABLE messages ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"
            )
        if "attachments" not in cols:
            conn.execute(
                "ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'"
            )
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )


def get_all_settings() -> dict[str, str]:
    """Return all settings merged with defaults."""
    result = dict(DEFAULT_SETTINGS)
    with _get_connection() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        for row in rows:
            result[row["key"]] = row["value"]
    return result


def update_settings(patch: dict) -> dict[str, str]:
    """Update settings keys with stringified values and return full settings."""
    if patch:
        with _get_connection() as conn:
            for key, value in patch.items():
                if value is None:
                    str_value = ""
                elif isinstance(value, bool):
                    str_value = "true" if value else "false"
                else:
                    str_value = str(value)
                conn.execute(
                    """
                    INSERT INTO settings (key, value)
                    VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    (str(key), str_value),
                )
    return get_all_settings()


def _row_to_message(row: sqlite3.Row) -> dict:
    """Return a message row with attachments decoded from JSON."""
    data = dict(row)
    raw = data.get("attachments")
    try:
        attachments = json.loads(raw) if raw else []
    except (TypeError, json.JSONDecodeError):
        attachments = []
    data["attachments"] = attachments if isinstance(attachments, list) else []
    return data


def add_message(
    role: str,
    content: str,
    kind: str = "chat",
    attachments: list[dict] | None = None,
) -> dict:
    """Insert a message and return its record."""
    if role not in _VALID_ROLES:
        raise ValueError(f"Invalid role: {role}")
    if kind not in _VALID_KINDS:
        raise ValueError(f"Invalid kind: {kind}")
    now = _now_iso()
    attachments_json = json.dumps(attachments or [], ensure_ascii=False)
    with _get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO messages (role, content, kind, attachments, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (role, content, kind, attachments_json, now),
        )
        row = conn.execute(
            "SELECT * FROM messages WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return _row_to_message(row)


def list_messages(limit: int = 100, include_archived: bool = False) -> list[dict]:
    """Return up to `limit` most recent messages in chronological order."""
    safe_limit = max(1, int(limit))
    where_clause = "" if include_archived else "WHERE archived = 0"
    with _get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM (
                SELECT * FROM messages {where_clause} ORDER BY id DESC LIMIT ?
            ) ORDER BY id ASC
            """,
            (safe_limit,),
        ).fetchall()
        return [_row_to_message(row) for row in rows]


def clear_messages() -> str:
    """Clear the chat screen only: keep every message as history and return the cut-off time."""
    cleared_at = _now_iso()
    with _get_connection() as conn:
        conn.execute(
            """
            INSERT INTO settings (key, value)
            VALUES ('screen_cleared_at', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (cleared_at,),
        )
    return cleared_at


def get_screen_cleared_at() -> str:
    """Return the moment the chat screen was last cleared, or '' if never."""
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT value FROM settings WHERE key = 'screen_cleared_at'"
        ).fetchone()
    return str(row["value"]) if row is not None else ""


def list_items(item_type: str | None = None, status: str | None = None) -> list[dict]:
    """List items ordered by active -> paused -> done, then updated_at DESC."""
    clauses: list[str] = []
    params: list[object] = []
    if item_type is not None:
        clauses.append("type = ?")
        params.append(item_type)
    if status is not None:
        clauses.append("status = ?")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    query = f"""
        SELECT * FROM items
        {where_sql}
        ORDER BY
            CASE status
                WHEN 'active' THEN 0
                WHEN 'paused' THEN 1
                WHEN 'done' THEN 2
                ELSE 3
            END ASC,
            updated_at DESC,
            id DESC
    """
    with _get_connection() as conn:
        rows = conn.execute(query, params).fetchall()
        return [dict(row) for row in rows]


def upsert_item(
    type: str,
    title: str,
    detail: str = "",
    status: str = "active",
    needs_search: int = 0,
    next_check_at: str | None = None,
) -> dict:
    """Update an existing active/paused item with matching type + normalized title, or insert."""
    if type not in _VALID_ITEM_TYPES:
        raise ValueError(f"Invalid item type: {type}")
    if status not in _VALID_ITEM_STATUSES:
        raise ValueError(f"Invalid item status: {status}")

    clean_title = title.strip()
    norm_title = _normalize_title(clean_title)
    now = _now_iso()
    search_flag = 1 if needs_search else 0

    with _get_connection() as conn:
        candidates = conn.execute(
            """
            SELECT * FROM items
            WHERE type = ? AND status IN ('active', 'paused')
            ORDER BY updated_at DESC, id DESC
            """,
            (type,),
        ).fetchall()

        matched = None
        for row in candidates:
            if _normalize_title(row["title"]) == norm_title:
                matched = row
                break

        if matched is not None:
            new_detail = detail if detail else matched["detail"]
            new_next_check = (
                next_check_at if next_check_at is not None else matched["next_check_at"]
            )
            conn.execute(
                """
                UPDATE items
                SET title = ?,
                    detail = ?,
                    status = ?,
                    needs_search = ?,
                    next_check_at = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    clean_title or matched["title"],
                    new_detail,
                    status,
                    search_flag,
                    new_next_check,
                    now,
                    matched["id"],
                ),
            )
            updated = conn.execute(
                "SELECT * FROM items WHERE id = ?",
                (matched["id"],),
            ).fetchone()
            return dict(updated)

        cur = conn.execute(
            """
            INSERT INTO items (
                type, title, detail, status, needs_search,
                next_check_at, last_checked_at, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (
                type,
                clean_title,
                detail,
                status,
                search_flag,
                next_check_at,
                now,
                now,
            ),
        )
        inserted = conn.execute(
            "SELECT * FROM items WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return dict(inserted)


def update_item(item_id: int, **fields) -> dict | None:
    """Update allowed fields on an item by ID, returning the updated dict or None."""
    updates: dict[str, object] = {}
    for key, value in fields.items():
        if key not in _UPDATABLE_ITEM_FIELDS:
            continue
        if key == "type" and value not in _VALID_ITEM_TYPES:
            raise ValueError(f"Invalid item type: {value}")
        if key == "status" and value not in _VALID_ITEM_STATUSES:
            raise ValueError(f"Invalid item status: {value}")
        if key == "needs_search":
            updates[key] = 1 if value else 0
        else:
            updates[key] = value

    with _get_connection() as conn:
        existing = conn.execute(
            "SELECT * FROM items WHERE id = ?",
            (item_id,),
        ).fetchone()
        if existing is None:
            return None

        updates["updated_at"] = _now_iso()
        set_clause = ", ".join(f"{col} = ?" for col in updates.keys())
        params = list(updates.values()) + [item_id]
        conn.execute(f"UPDATE items SET {set_clause} WHERE id = ?", params)

        updated = conn.execute(
            "SELECT * FROM items WHERE id = ?",
            (item_id,),
        ).fetchone()
        return dict(updated) if updated is not None else None


def delete_item(item_id: int) -> bool:
    """Delete an item by ID. Returns True if a row was deleted."""
    with _get_connection() as conn:
        cur = conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        return cur.rowcount > 0


def add_heartbeat_log(
    status: str,
    summary: str,
    checked_count: int = 0,
    triggered_message_id: int | None = None,
) -> dict:
    """Insert a heartbeat execution log entry."""
    now = _now_iso()
    with _get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO heartbeat_logs (
                status, summary, checked_count, triggered_message_id, created_at
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (status, summary, int(checked_count), triggered_message_id, now),
        )
        row = conn.execute(
            "SELECT * FROM heartbeat_logs WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)


def list_heartbeat_logs(limit: int = 20) -> list[dict]:
    """Return newest heartbeat logs first."""
    safe_limit = max(1, int(limit))
    with _get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM heartbeat_logs ORDER BY id DESC LIMIT ?",
            (safe_limit,),
        ).fetchall()
        return [dict(row) for row in rows]


def count_today_heartbeats() -> int:
    """Count heartbeat_logs rows created on today's local YYYY-MM-DD."""
    today_prefix = datetime.now().strftime("%Y-%m-%d")
    with _get_connection() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM heartbeat_logs WHERE created_at LIKE ?",
            (f"{today_prefix}%",),
        ).fetchone()
        return int(row["cnt"]) if row is not None else 0
