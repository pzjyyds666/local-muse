from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from backend import db, magpie_client

logger = logging.getLogger("local_muse.extractor")

_SYSTEM_PROMPT = """你是本地个人陪伴助手的后台记忆与意图提取器。
请从刚刚结束的一轮对话中，提取**明确、高价值、值得长期记住或后续跟进**的信息。

规则：
1. 仅提取清晰、明确的信号；普通寒暄、随口客套或无实质内容不要提取。
2. items 类型仅限：
   - "followup": 需要后续跟进的事项、待确认的问题、短期安排（如：明天面试、等某个结果、几天后复查）
   - "goal": 用户的目标、计划、想完成的事情（如：学 Rust、准备马拉松、本周读完某本书）
   - "interest": 用户持续感兴趣的主题、爱好、关注领域（如：本地大模型、极简家居、手冲咖啡）
3. action 仅限：
   - "upsert": 新增或更新上述事项。如果与已有活跃/暂停事项相同或高度相近，请尽量复用相同的 title，并在 detail 中补充新进展。
   - "done": 仅当用户明确表示某个已有事项已完成、取消或不再需要跟进时使用，title 需匹配已有事项的 title。
4. needs_search: 如果该事项可以通过联网搜索获取最新动态、攻略或有用信息来主动帮助用户，设为 1，否则设为 0。
5. next_check_hours: 建议下次主动跟进的小时数（整数，如 24、72，或 null 表示按常规节奏/暂不指定）。
6. memories: 仅提取适合记忆的长期/中期信息，没有则为空列表 []。每条记忆必须由你判断归属 target：
   - "global": 跨工具通用、长期稳定的用户事实/偏好/规则/重要项目决策（例如职业背景、设备环境、编码/交互偏好、重要长期项目事实等），回填给用户的所有 AI 工具共用。
   - "muse_only": 仅属于 Muse 个人陪伴关系的内容（例如用户当下的情绪状态、随口倾诉、临时念头、只与日常陪伴节奏有关的对话默契），不污染全局记忆。

请严格输出合法 JSON，不要包含 Markdown 代码块之外的多余文字，格式如下：
{
  "items": [
    {
      "action": "upsert",
      "type": "followup",
      "title": "简短标题",
      "detail": "补充上下文与细节",
      "needs_search": 0,
      "next_check_hours": 24
    }
  ],
  "memories": [
    {
      "target": "muse_only",
      "text": "记忆内容",
      "kind": "fact",
      "tags": ["标签"]
    }
  ]
}
若本轮对话没有任何需要提取的事项或记忆，请返回：{"items": [], "memories": []}
"""


def _normalize_title(title: str) -> str:
    return " ".join(title.strip().lower().split())


def _compute_next_check_at(hours: Any) -> str | None:
    if hours is None or isinstance(hours, bool):
        return None
    try:
        h = float(hours)
    except (TypeError, ValueError):
        return None
    if h <= 0:
        return None
    target = datetime.now() + timedelta(hours=h)
    return target.isoformat(timespec="seconds")


def _format_existing_items(items: list[dict[str, Any]]) -> str:
    relevant = [it for it in items if it.get("status") in ("active", "paused")]
    if not relevant:
        return "（当前暂无已有事项）"
    lines: list[str] = []
    for it in relevant[:40]:
        lines.append(
            f"- [{it.get('type')}] ({it.get('status')}) {it.get('title')}: {it.get('detail', '')}"
        )
    return "\n".join(lines)


async def extract_from_turn(user_message: str, assistant_message: str) -> None:
    """Extract high-signal items and memories in the background after a chat turn."""
    try:
        if not user_message.strip():
            return

        settings = db.get_all_settings()
        base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
        api_key = settings.get("magpie_api_key", "")

        model = (settings.get("light_model") or "").strip() or (
            settings.get("chat_model") or ""
        ).strip()
        if not model:
            models = await magpie_client.list_models(base_url, api_key)
            if not models:
                logger.info("Skipping extraction: no model available")
                return
            model = models[0]

        existing_items = db.list_items()
        existing_summary = _format_existing_items(existing_items)

        user_prompt = (
            f"已有活跃/暂停事项：\n{existing_summary}\n\n"
            f"本轮对话：\n"
            f"用户：{user_message.strip()}\n"
            f"助手：{assistant_message.strip()}"
        )

        result = await magpie_client.complete_json(
            messages=[
                {"role": "system", "content": _SYSTEM_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            model=model,
            base_url=base_url,
            api_key=api_key,
        )
        if not isinstance(result, dict):
            return

        existing_lookup: dict[tuple[str, str], dict[str, Any]] = {}
        title_only_lookup: dict[str, dict[str, Any]] = {}
        for it in existing_items:
            if it.get("status") in ("active", "paused"):
                norm = _normalize_title(str(it.get("title") or ""))
                itype = str(it.get("type") or "")
                if norm:
                    existing_lookup[(itype, norm)] = it
                    title_only_lookup[norm] = it

        raw_items = result.get("items")
        if isinstance(raw_items, list):
            for entry in raw_items:
                if not isinstance(entry, dict):
                    continue
                action = str(entry.get("action") or "upsert").strip().lower()
                item_type = str(entry.get("type") or "").strip().lower()
                title = str(entry.get("title") or "").strip()
                detail = str(entry.get("detail") or "").strip()

                if not title or item_type not in ("interest", "goal", "followup"):
                    continue

                if action == "done":
                    norm = _normalize_title(title)
                    match = existing_lookup.get((item_type, norm)) or title_only_lookup.get(norm)
                    if match and match.get("id") is not None:
                        db.update_item(int(match["id"]), status="done")
                    continue

                if action == "upsert":
                    needs_search = (
                        1 if entry.get("needs_search") in (1, True, "1", "true") else 0
                    )
                    next_check_at = _compute_next_check_at(entry.get("next_check_hours"))
                    db.upsert_item(
                        type=item_type,
                        title=title,
                        detail=detail,
                        status="active",
                        needs_search=needs_search,
                        next_check_at=next_check_at,
                    )

        if settings.get("magpie_memory_enabled", "true") == "true":
            raw_memories = result.get("memories")
            if isinstance(raw_memories, list):
                for mem in raw_memories:
                    if not isinstance(mem, dict):
                        continue
                    text = str(mem.get("text") or "").strip()
                    if not text:
                        continue
                    kind = str(mem.get("kind") or "fact").strip().lower()
                    if kind not in ("fact", "preference", "profile", "rule", "episode"):
                        kind = "fact"
                    target = str(mem.get("target") or "muse_only").strip().lower()
                    raw_tags = mem.get("tags")
                    tags = (
                        [str(t).strip() for t in raw_tags if str(t).strip()]
                        if isinstance(raw_tags, list)
                        else []
                    )
                    if target == "global":
                        clean_tags = [
                            t for t in tags if t != magpie_client.MUSE_MEMORY_TAG
                        ]
                        await magpie_client.save_magpie_memory(
                            text=text,
                            kind=kind,
                            tags=clean_tags or None,
                            scope="global",
                            why="Local Muse 自动识别为跨工具通用记忆并回填全局",
                            base_url=base_url,
                            api_key=api_key,
                        )
                    else:
                        muse_tags = list(
                            dict.fromkeys([magpie_client.MUSE_MEMORY_TAG, *tags])
                        )
                        await magpie_client.save_magpie_memory(
                            text=text,
                            kind=kind,
                            tags=muse_tags,
                            scope="project",
                            project=magpie_client.MUSE_MEMORY_PROJECT,
                            why="Local Muse 专属陪伴记忆（仅留私有库）",
                            base_url=base_url,
                            api_key=api_key,
                        )
    except Exception as exc:
        logger.warning("extract_from_turn failed safely: %s", exc)
