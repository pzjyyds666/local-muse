from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend import db, extractor, magpie_client, notifier, scheduler

logger = logging.getLogger("local_muse.app")

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_FRONTEND_OUT = _PROJECT_ROOT / "frontend" / "out"
_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()
_ACTIVE_RUN: dict[str, Any] | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    db.init_db()
    scheduler.start_scheduler()
    try:
        yield
    finally:
        scheduler.stop_scheduler()


app = FastAPI(title="Local Muse", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _sse_event(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _spawn_extraction_task(user_message: str, assistant_message: str) -> None:
    task = asyncio.create_task(
        extractor.extract_from_turn(user_message, assistant_message)
    )
    _BACKGROUND_TASKS.add(task)

    def _cleanup(done_task: asyncio.Task[Any]) -> None:
        _BACKGROUND_TASKS.discard(done_task)
        try:
            exc = done_task.exception()
            if exc is not None:
                logger.warning("Background extraction error: %s", exc)
        except asyncio.CancelledError:
            pass

    task.add_done_callback(_cleanup)


def _merge_memory_blocks(*blocks: str) -> str:
    seen: set[str] = set()
    lines: list[str] = []
    for block in blocks:
        for raw_line in (block or "").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("(looked in:"):
                continue
            if line not in seen:
                seen.add(line)
                lines.append(line)
    return "\n".join(lines)


def _format_items_context(items: list[dict[str, Any]]) -> str:
    active = [it for it in items if it.get("status") == "active"]
    if not active:
        return ""
    lines: list[str] = []
    for it in active[:20]:
        detail = str(it.get("detail") or "").strip()
        suffix = f" — {detail}" if detail else ""
        lines.append(f"- [{it.get('type')}] {it.get('title')}{suffix}")
    return "你当前记住的活跃关注点与目标：\n" + "\n".join(lines)


@app.get("/api/health")
async def get_health() -> dict[str, Any]:
    settings = db.get_all_settings()
    magpie_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    return {
        "ok": True,
        "magpie_url": magpie_url,
        "heartbeat_enabled": settings.get("heartbeat_enabled", "true") == "true",
        "today_heartbeats": db.count_today_heartbeats(),
    }


@app.get("/api/messages")
async def get_messages(limit: int = Query(default=100, ge=1, le=500)) -> dict[str, Any]:
    active_stream = None
    if _ACTIVE_RUN is not None and _ACTIVE_RUN.get("status") == "streaming":
        active_stream = {"content": "".join(_ACTIVE_RUN["chunks"])}
    return {
        "messages": db.list_messages(limit=limit),
        "active_stream": active_stream,
    }


async def _run_chat_generation(
    run: dict[str, Any],
    chat_messages: list[dict[str, str]],
    chat_model: str,
    base_url: str,
    api_key: str,
    user_text: str,
) -> None:
    global _ACTIVE_RUN
    cond: asyncio.Condition = run["cond"]
    try:
        async for delta in magpie_client.stream_chat(
            messages=chat_messages,
            model=chat_model,
            base_url=base_url,
            api_key=api_key,
        ):
            if delta:
                async with cond:
                    run["chunks"].append(delta)
                    cond.notify_all()

        assistant_text = "".join(run["chunks"]).strip()
        if not assistant_text:
            async with cond:
                run["error"] = "模型返回为空，请稍后重试。"
                run["status"] = "error"
                cond.notify_all()
            return

        assistant_msg = db.add_message("assistant", assistant_text, kind="chat")
        async with cond:
            run["assistant_message"] = assistant_msg
            run["status"] = "done"
            cond.notify_all()
        _spawn_extraction_task(user_text, assistant_text)
    except Exception as exc:
        logger.warning("Chat stream failed: %s", exc)
        async with cond:
            run["error"] = str(exc)
            run["status"] = "error"
            cond.notify_all()
    finally:
        if _ACTIVE_RUN is run:
            _ACTIVE_RUN = None


@app.post("/api/chat")
async def post_chat(payload: dict[str, Any] = Body(...)) -> StreamingResponse:
    raw_message = payload.get("message")
    if not isinstance(raw_message, str) or not raw_message.strip():
        raise HTTPException(status_code=400, detail="message must be a non-empty string")
    user_text = raw_message.strip()

    user_msg = db.add_message("user", user_text, kind="chat")
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")

    chat_model = (settings.get("chat_model") or "").strip()
    if not chat_model:
        models = await magpie_client.list_models(base_url, api_key)
        if models:
            chat_model = models[0]

    persona_prompt = (settings.get("persona_prompt") or "").strip()
    companion_name = (settings.get("companion_name") or "Muse").strip()

    items_context = _format_items_context(db.list_items(status="active"))
    magpie_memory_on = settings.get("magpie_memory_enabled", "true") == "true"
    memory_context = ""
    if magpie_memory_on:
        profile_mem, pref_mem, query_mem = await asyncio.gather(
            magpie_client.search_magpie_memory(
                query="", kind="profile", limit=8, base_url=base_url, api_key=api_key
            ),
            magpie_client.search_magpie_memory(
                query="", kind="preference", limit=5, base_url=base_url, api_key=api_key
            ),
            magpie_client.search_magpie_memory(
                query=user_text, limit=5, base_url=base_url, api_key=api_key
            ),
        )
        memory_context = _merge_memory_blocks(profile_mem, pref_mem, query_mem)

    capability_note = (
        "你的运行环境与可读范围说明（回答用户关于你能读到什么或自身能力时，请如实基于以下事实）：\n"
        "1. 你可以读取当前本地对话历史（本地 SQLite 持久化保存）；\n"
        "2. 你可以读取由对话自动提炼并维护的「兴趣 / 目标 / 跟进点」列表；\n"
        f"3. 跨工具共享记忆（Magpie Memory）：{'已开启，下方已自动注入你的个人资料、偏好及相关长期记忆' if magpie_memory_on else '当前在设置中处于关闭状态'}；\n"
        "4. 你具备后台定时巡检（Heartbeat）能力，可在后台结合轻量联网搜索追踪跟进点并通过 macOS 系统弹窗主动联系用户；\n"
        "5. 你不能直接扫描用户硬盘里的任意本地文件或未经授权的私人账号/外部软件内部数据。"
    )

    system_parts = [f"你的名字是「{companion_name}」。", capability_note]
    if persona_prompt:
        system_parts.append(persona_prompt)
    if items_context:
        system_parts.append(items_context)
    if memory_context:
        system_parts.append(f"来自 Magpie 跨工具记忆的已知用户背景与偏好：\n{memory_context}")

    recent_history = db.list_messages(limit=24)
    chat_messages: list[dict[str, str]] = [
        {"role": "system", "content": "\n\n".join(system_parts)}
    ]
    for msg in recent_history:
        role = str(msg.get("role") or "")
        if role in ("user", "assistant"):
            chat_messages.append({"role": role, "content": str(msg.get("content") or "")})

    global _ACTIVE_RUN

    if not chat_model:
        async def error_stream() -> AsyncIterator[str]:
            yield _sse_event({"type": "user_message", "message": user_msg})
            yield _sse_event(
                {
                    "type": "error",
                    "error": "未找到可用模型，请检查 Magpie 网关是否启动或在设置中配置模型。",
                }
            )

        return StreamingResponse(
            error_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    run: dict[str, Any] = {
        "chunks": [],
        "status": "streaming",
        "assistant_message": None,
        "error": None,
        "cond": asyncio.Condition(),
    }
    _ACTIVE_RUN = run
    gen_task = asyncio.create_task(
        _run_chat_generation(
            run=run,
            chat_messages=chat_messages,
            chat_model=chat_model,
            base_url=base_url,
            api_key=api_key,
            user_text=user_text,
        )
    )
    _BACKGROUND_TASKS.add(gen_task)
    gen_task.add_done_callback(_BACKGROUND_TASKS.discard)

    async def event_stream() -> AsyncIterator[str]:
        yield _sse_event({"type": "user_message", "message": user_msg})
        cond: asyncio.Condition = run["cond"]
        cursor = 0
        while True:
            async with cond:
                while cursor == len(run["chunks"]) and run["status"] == "streaming":
                    await cond.wait()
                new_chunks = run["chunks"][cursor:]
                cursor = len(run["chunks"])
                status = run["status"]
                assistant_msg = run["assistant_message"]
                err_msg = run["error"]

            for chunk in new_chunks:
                yield _sse_event({"type": "delta", "content": chunk})

            if status == "done" and assistant_msg is not None:
                yield _sse_event({"type": "done", "message": assistant_msg})
                break
            if status == "error":
                yield _sse_event({"type": "error", "error": err_msg or "对话生成出错"})
                break

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.delete("/api/messages")
async def delete_messages() -> dict[str, Any]:
    db.clear_messages()
    return {"ok": True}


@app.get("/api/items")
async def get_items(
    type: str | None = Query(default=None),
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    return {"items": db.list_items(item_type=type, status=status)}


@app.patch("/api/items/{item_id}")
async def patch_item(
    item_id: int, payload: dict[str, Any] = Body(...)
) -> dict[str, Any]:
    allowed = {"status", "title", "detail", "needs_search"}
    fields: dict[str, Any] = {}
    for key in allowed:
        if key in payload:
            value = payload[key]
            if key == "needs_search":
                value = 1 if value in (1, True, "1", "true") else 0
            fields[key] = value

    try:
        updated = db.update_item(item_id, **fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(status_code=404, detail="Item not found")
    return {"item": updated}


@app.delete("/api/items/{item_id}")
async def delete_item(item_id: int) -> dict[str, Any]:
    deleted = db.delete_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Item not found")
    return {"ok": True}


@app.get("/api/settings")
async def get_settings() -> dict[str, Any]:
    settings = db.get_all_settings()
    resolved = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    return {"settings": settings, "resolved_magpie_url": resolved}


@app.put("/api/settings")
async def put_settings(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    updated = db.update_settings(payload)
    scheduler.reschedule_scheduler()
    return {"settings": updated}


@app.get("/api/models")
async def get_models() -> dict[str, Any]:
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")
    models = await magpie_client.list_models(base_url, api_key)
    return {"models": models, "base_url": base_url}


@app.post("/api/heartbeat/run")
async def post_heartbeat_run() -> dict[str, Any]:
    return await scheduler.run_heartbeat(manual=True)


@app.get("/api/heartbeat/logs")
async def get_heartbeat_logs(
    limit: int = Query(default=20, ge=1, le=200),
) -> dict[str, Any]:
    settings = db.get_all_settings()
    try:
        daily_limit = int(settings.get("heartbeat_daily_limit", "10") or "10")
    except ValueError:
        daily_limit = 10
    return {
        "logs": db.list_heartbeat_logs(limit=limit),
        "today_count": db.count_today_heartbeats(),
        "daily_limit": daily_limit,
    }


@app.post("/api/notify/test")
async def post_notify_test() -> dict[str, Any]:
    settings = db.get_all_settings()
    ok = notifier.send_macos_notification(
        settings.get("companion_name", "Muse"),
        "这是一条来自本地 Muse 伙伴的测试通知",
        enabled=True,
    )
    return {"ok": ok}


if (_FRONTEND_OUT / "index.html").is_file():
    app.mount(
        "/",
        StaticFiles(directory=str(_FRONTEND_OUT), html=True),
        name="frontend",
    )
else:

    @app.get("/")
    async def root_fallback() -> dict[str, str]:
        return {
            "status": "frontend_not_built",
            "hint": "Run npm run build in frontend/",
        }
