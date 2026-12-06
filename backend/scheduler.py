from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from typing import Any

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from backend import db, magpie_client, notifier

logger = logging.getLogger("local_muse.scheduler")

_scheduler: AsyncIOScheduler | None = None
_heartbeat_lock = asyncio.Lock()

_HEARTBEAT_SYSTEM_PROMPT = """你是一个温暖、克制、真诚的本地个人陪伴助手（Muse）。
现在你在后台进行一次「定期主动巡检」，查看用户的活跃跟进点、目标和兴趣，以及可选的联网搜索结果。

你的任务是判断是否真的有**对用户有帮助、不打扰、不废话**的跟进建议或信息可以主动分享。
请遵守以下原则：
1. 宁缺毋滥：如果没有明确的新进展、实用线索或恰当的关怀节点，请将 should_notify 设为 false，不要为了发消息而发消息。
2. 如果用户刚刚在最近几条对话中已经聊过同一件事，不要重复提醒。
3. 语气自然、简短、温暖，像了解用户近况的朋友，不要像任务机器人或汇报清单。
4. 如果从最近对话或巡检信息中能确定某个事项已经完成，可以把它的 id 放进 mark_done_ids。

请严格返回如下 JSON：
{
  "should_notify": true,
  "summary": "简短的一句话中文巡检日志摘要",
  "message": "如果要主动联系用户，这里写发给用户的中文消息；否则为空字符串",
  "mark_done_ids": []
}
"""

_TYPE_PRIORITY = {"followup": 0, "goal": 1, "interest": 2}


def _parse_iso_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
        if dt.tzinfo is not None:
            dt = dt.astimezone().replace(tzinfo=None)
        return dt
    except ValueError:
        return None


def _is_due(item: dict[str, Any], now: datetime) -> bool:
    next_check = _parse_iso_dt(item.get("next_check_at"))
    if next_check is None:
        return True
    return next_check <= now


def _item_sort_key(item: dict[str, Any], now: datetime) -> tuple[int, int, int, str]:
    due_rank = 0 if _is_due(item, now) else 1
    type_rank = _TYPE_PRIORITY.get(str(item.get("type") or ""), 3)
    search_rank = 0 if item.get("needs_search") == 1 else 1
    updated_at = str(item.get("updated_at") or "")
    # Negate updated_at ordering via reverse later or secondary sort; keep tuple clean.
    return (due_rank, type_rank, search_rank, updated_at)


def _select_items_to_check(active_items: list[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    # Sort by updated_at DESC first so stable secondary order preserves newest updates.
    by_recent = sorted(
        active_items,
        key=lambda it: str(it.get("updated_at") or ""),
        reverse=True,
    )
    prioritized = sorted(
        by_recent,
        key=lambda it: (
            0 if _is_due(it, now) else 1,
            _TYPE_PRIORITY.get(str(it.get("type") or ""), 3),
            0 if it.get("needs_search") == 1 else 1,
        ),
    )
    due_items = [it for it in prioritized if _is_due(it, now)]
    chosen = due_items if due_items else prioritized
    return chosen[:3]


async def run_heartbeat(manual: bool = False) -> dict[str, Any]:
    """Run one proactive heartbeat inspection cycle."""
    async with _heartbeat_lock:
        try:
            settings = db.get_all_settings()
            today_count = db.count_today_heartbeats()
            try:
                daily_limit = int(settings.get("heartbeat_daily_limit", "10") or "10")
            except ValueError:
                daily_limit = 10

            if not manual and today_count >= daily_limit:
                log = db.add_heartbeat_log(
                    status="skipped_budget",
                    summary=f"今日巡检已达上限 ({today_count}/{daily_limit})，跳过自动巡检",
                    checked_count=0,
                    triggered_message_id=None,
                )
                return {"log": log, "proactive_message": None}

            active_items = db.list_items(status="active")
            if not active_items:
                log = db.add_heartbeat_log(
                    status="idle",
                    summary="当前没有需要巡检的活跃事项",
                    checked_count=0,
                    triggered_message_id=None,
                )
                return {"log": log, "proactive_message": None}

            base_url = magpie_client.resolve_base_url(
                settings.get("magpie_base_url", "")
            )
            api_key = settings.get("magpie_api_key", "")
            model = (settings.get("light_model") or "").strip() or (
                settings.get("chat_model") or ""
            ).strip()
            if not model:
                models = await magpie_client.list_models(base_url, api_key)
                if models:
                    model = models[0]

            if not model:
                log = db.add_heartbeat_log(
                    status="no_model",
                    summary="未配置或未检测到可用模型，无法执行巡检",
                    checked_count=0,
                    triggered_message_id=None,
                )
                return {"log": log, "proactive_message": None}

            now = datetime.now()
            now_iso = now.isoformat(timespec="seconds")
            items_to_check = _select_items_to_check(active_items, now)

            checked_blocks: list[str] = []
            for item in items_to_check:
                search_snippet = ""
                if item.get("needs_search") == 1:
                    search_snippet = await magpie_client.web_search(
                        str(item.get("title") or "")
                    )
                db.update_item(int(item["id"]), last_checked_at=now_iso)

                block = (
                    f"- ID={item['id']} | 类型={item.get('type')} | 标题={item.get('title')}\n"
                    f"  详情：{item.get('detail') or '无'}\n"
                    f"  上次巡检：{item.get('last_checked_at') or '从未'}"
                )
                if search_snippet:
                    block += f"\n  联网搜索参考：\n{search_snippet}"
                checked_blocks.append(block)

            recent_messages = db.list_messages(limit=10)
            history_lines = [
                f"[{m.get('role')}/{m.get('kind', 'chat')}] {m.get('content', '')}"
                for m in recent_messages
            ]
            history_text = "\n".join(history_lines) if history_lines else "（暂无历史对话）"

            companion_name = settings.get("companion_name", "Muse")
            persona_prompt = settings.get("persona_prompt", "")
            trigger_label = "用户手动点击了立即巡检" if manual else "后台定时巡检"

            user_prompt = (
                f"伙伴名称：{companion_name}\n"
                f"人设参考：{persona_prompt}\n"
                f"触发方式：{trigger_label}\n"
                f"当前本地时间：{now.strftime('%Y-%m-%d %H:%M')}\n\n"
                f"本次重点巡检事项：\n" + "\n".join(checked_blocks) + "\n\n"
                f"最近对话上下文：\n{history_text}"
            )

            decision = await magpie_client.complete_json(
                messages=[
                    {"role": "system", "content": _HEARTBEAT_SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
                model=model,
                base_url=base_url,
                api_key=api_key,
            )

            if not isinstance(decision, dict):
                log = db.add_heartbeat_log(
                    status="error",
                    summary="巡检完成但模型返回格式无效",
                    checked_count=len(items_to_check),
                    triggered_message_id=None,
                )
                return {"log": log, "proactive_message": None}

            active_ids = {int(it["id"]) for it in active_items if it.get("id") is not None}
            raw_done_ids = decision.get("mark_done_ids")
            if isinstance(raw_done_ids, list):
                for raw_id in raw_done_ids:
                    try:
                        item_id = int(raw_id)
                    except (TypeError, ValueError):
                        continue
                    if item_id in active_ids:
                        db.update_item(item_id, status="done")

            should_notify = bool(decision.get("should_notify"))
            proactive_text = str(decision.get("message") or "").strip()
            summary = str(decision.get("summary") or "").strip()

            if should_notify and proactive_text:
                proactive_msg = db.add_message(
                    "assistant", proactive_text, kind="proactive"
                )
                notif_enabled = (
                    settings.get("notifications_enabled", "true") == "true"
                )
                notifier.send_macos_notification(
                    companion_name, proactive_text, enabled=notif_enabled
                )
                log = db.add_heartbeat_log(
                    status="notified",
                    summary=summary or f"针对 {len(items_to_check)} 项内容发送了主动跟进",
                    checked_count=len(items_to_check),
                    triggered_message_id=proactive_msg["id"],
                )
                return {"log": log, "proactive_message": proactive_msg}

            log = db.add_heartbeat_log(
                status="ok",
                summary=summary or f"已检查 {len(items_to_check)} 个事项，暂无需打扰",
                checked_count=len(items_to_check),
                triggered_message_id=None,
            )
            return {"log": log, "proactive_message": None}
        except Exception as exc:
            logger.exception("Heartbeat run failed: %s", exc)
            log = db.add_heartbeat_log(
                status="error",
                summary=f"巡检异常: {exc}",
                checked_count=0,
                triggered_message_id=None,
            )
            return {"log": log, "proactive_message": None}


def reschedule_scheduler() -> None:
    """Apply latest heartbeat settings to the APScheduler job."""
    global _scheduler
    if _scheduler is None:
        return

    try:
        if _scheduler.get_job("heartbeat") is not None:
            _scheduler.remove_job("heartbeat")
    except Exception as exc:
        logger.warning("Failed removing existing heartbeat job: %s", exc)

    settings = db.get_all_settings()
    if settings.get("heartbeat_enabled", "true") != "true":
        logger.info("Heartbeat scheduler disabled by settings")
        return

    try:
        minutes = int(settings.get("heartbeat_interval_minutes", "120") or "120")
    except ValueError:
        minutes = 120
    minutes = max(1, minutes)

    _scheduler.add_job(
        run_heartbeat,
        trigger="interval",
        minutes=minutes,
        id="heartbeat",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    logger.info("Scheduled heartbeat every %d minutes", minutes)


def start_scheduler() -> None:
    """Initialize and start the global AsyncIOScheduler."""
    global _scheduler
    if _scheduler is None:
        _scheduler = AsyncIOScheduler()
    if not _scheduler.running:
        _scheduler.start()
    reschedule_scheduler()


def stop_scheduler() -> None:
    """Stop the global AsyncIOScheduler cleanly."""
    global _scheduler
    if _scheduler is not None:
        try:
            if _scheduler.running:
                _scheduler.shutdown(wait=False)
        except Exception as exc:
            logger.warning("Error shutting down scheduler: %s", exc)
        _scheduler = None
