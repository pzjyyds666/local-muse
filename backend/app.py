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
    chat_messages: list[dict[str, Any]],
    chat_model: str,
    base_url: str,
    api_key: str,
    user_text: str,
    mcp_tools: list[dict[str, Any]] | None = None,
    mcp_endpoint: str = "",
) -> None:
    global _ACTIVE_RUN
    cond: asyncio.Condition = run["cond"]
    try:
        working_messages: list[dict[str, Any]] = list(chat_messages)
        use_stream_fallback = True

        if mcp_tools:
            try:
                for _round in range(4):
                    resp = await magpie_client.complete_with_tools(
                        messages=working_messages,
                        tools=mcp_tools,
                        model=chat_model,
                        base_url=base_url,
                        api_key=api_key,
                    )
                    tool_calls = resp.get("tool_calls") or []
                    content = (resp.get("content") or "").strip()

                    if not tool_calls:
                        if content:
                            async with cond:
                                run["chunks"].append(content)
                                cond.notify_all()
                            use_stream_fallback = False
                        break

                    working_messages.append(
                        {
                            "role": "assistant",
                            "content": content or None,
                            "tool_calls": tool_calls,
                        }
                    )

                    async def _exec_tc(tc: dict[str, Any]) -> dict[str, Any]:
                        fn = tc.get("function") or {}
                        t_name = str(fn.get("name") or "")
                        raw_args = fn.get("arguments") or "{}"
                        try:
                            args = (
                                json.loads(raw_args)
                                if isinstance(raw_args, str)
                                else dict(raw_args)
                            )
                        except Exception:
                            args = {}
                        output = await magpie_client.call_mcp_tool(
                            tool_name=t_name,
                            arguments=args,
                            base_url=base_url,
                            api_key=api_key,
                            mcp_endpoint=mcp_endpoint,
                        )
                        return {
                            "role": "tool",
                            "tool_call_id": str(tc.get("id") or t_name),
                            "content": output,
                        }

                    tool_results = await asyncio.gather(
                        *(_exec_tc(tc) for tc in tool_calls)
                    )
                    working_messages.extend(tool_results)
            except Exception as tool_exc:
                logger.info(
                    "Tool-calling loop skipped/fallback to stream_chat: %s",
                    tool_exc,
                )
                use_stream_fallback = True

        if use_stream_fallback:
            async for delta in magpie_client.stream_chat(
                messages=working_messages,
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
    magpie_mcp_on = settings.get("magpie_mcp_enabled", "true") == "true"
    mcp_endpoint = settings.get("magpie_mcp_endpoint", "/mcp/magpie/hub/antigravity")

    mcp_tools: list[dict[str, Any]] = []
    if magpie_mcp_on:
        mcp_tools = await magpie_client.list_mcp_tools(
            base_url=base_url, api_key=api_key, mcp_endpoint=mcp_endpoint
        )

    memory_context = ""
    muse_memory_context = ""
    if magpie_memory_on:
        profile_mem, pref_mem, query_mem, muse_recent_mem, muse_query_mem = (
            await asyncio.gather(
                magpie_client.search_magpie_memory(
                    query="",
                    kind="profile",
                    limit=8,
                    scope="global",
                    base_url=base_url,
                    api_key=api_key,
                ),
                magpie_client.search_magpie_memory(
                    query="",
                    kind="preference",
                    limit=5,
                    scope="global",
                    base_url=base_url,
                    api_key=api_key,
                ),
                magpie_client.search_magpie_memory(
                    query=user_text,
                    limit=5,
                    scope="global",
                    base_url=base_url,
                    api_key=api_key,
                ),
                magpie_client.search_magpie_memory(
                    query="",
                    limit=8,
                    scope="project",
                    project=magpie_client.MUSE_MEMORY_PROJECT,
                    tags=[magpie_client.MUSE_MEMORY_TAG],
                    base_url=base_url,
                    api_key=api_key,
                ),
                magpie_client.search_magpie_memory(
                    query=user_text,
                    limit=5,
                    scope="project",
                    project=magpie_client.MUSE_MEMORY_PROJECT,
                    tags=[magpie_client.MUSE_MEMORY_TAG],
                    base_url=base_url,
                    api_key=api_key,
                ),
            )
        )
        memory_context = _merge_memory_blocks(profile_mem, pref_mem, query_mem)
        muse_memory_context = _merge_memory_blocks(muse_recent_mem, muse_query_mem)

    mcp_status_text = (
        f"已开放 {len(mcp_tools)} 个 Magpie MCP 工具（可直接调用记忆检索/保存、历史 Agent 会话搜索与读取、联网搜索、图片/音频工具等）"
        if mcp_tools
        else ("已在设置中开启，但当前未检测到可用 MCP 工具" if magpie_mcp_on else "当前在设置中处于关闭状态")
    )

    capability_note = (
        "你的运行环境与可读范围说明（回答用户关于你能读到什么或自身能力时，请如实基于以下事实）：\n"
        "1. 你可以读取当前本地对话历史（本地 SQLite 持久化保存）；\n"
        "2. 你可以读取由对话自动提炼并维护的「兴趣 / 目标 / 跟进点」列表；\n"
        f"3. 跨工具共享记忆（Magpie Memory）：{'已开启，下方已自动注入你的个人资料、偏好及相关长期记忆' if magpie_memory_on else '当前在设置中处于关闭状态'}；\n"
        f"4. Magpie MCP 工具集：{mcp_status_text}；\n"
        "5. 你具备后台定时巡检（Heartbeat）能力，可在后台结合联网搜索追踪跟进点并通过 macOS 系统弹窗主动联系用户；\n"
        "6. 你不能直接扫描用户硬盘里未通过工具暴露的任意本地文件或未经授权的私人账号。"
    )

    system_parts = [f"你的名字是「{companion_name}」。", capability_note]
    if persona_prompt:
        system_parts.append(persona_prompt)
    if items_context:
        system_parts.append(items_context)
    if muse_memory_context:
        system_parts.append(
            f"来自 Muse 专属记忆库（#muse-only）：\n{muse_memory_context}"
        )
    if memory_context:
        system_parts.append(f"来自用户 Magpie 全局记忆：\n{memory_context}")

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
            mcp_tools=mcp_tools,
            mcp_endpoint=mcp_endpoint,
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


@app.get("/api/memories")
async def get_memories() -> dict[str, Any]:
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")
    muse_raw, global_raw = await asyncio.gather(
        magpie_client.search_magpie_memory(
            query="",
            limit=25,
            scope="project",
            project=magpie_client.MUSE_MEMORY_PROJECT,
            tags=[magpie_client.MUSE_MEMORY_TAG],
            base_url=base_url,
            api_key=api_key,
        ),
        magpie_client.search_magpie_memory(
            query="",
            limit=25,
            scope="global",
            base_url=base_url,
            api_key=api_key,
        ),
    )
    muse_entries = magpie_client.parse_memory_entries(muse_raw)
    global_entries = [
        entry
        for entry in magpie_client.parse_memory_entries(global_raw)
        if magpie_client.MUSE_MEMORY_TAG not in entry.get("tags", [])
    ]
    return {
        "muse_memories": muse_entries,
        "global_memories": global_entries,
    }


@app.post("/api/memories/promote")
async def promote_memory(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    text = str(payload.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text is required")
    kind = str(payload.get("kind") or "fact").strip()
    raw_tags = payload.get("tags") or []
    clean_tags = [
        str(t).strip()
        for t in raw_tags
        if str(t).strip() and str(t).strip() != magpie_client.MUSE_MEMORY_TAG
    ]
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")

    saved = await magpie_client.save_magpie_memory(
        text=text,
        kind=kind,
        tags=clean_tags or None,
        scope="global",
        why="由用户在 Local Muse 中一键同步至全局 Magpie 记忆",
        base_url=base_url,
        api_key=api_key,
    )
    if not saved:
        raise HTTPException(status_code=502, detail="Failed to save to Magpie global memory")

    old_id = str(payload.get("id") or "").strip()
    if old_id:
        await magpie_client.forget_magpie_memory(
            old_id, base_url=base_url, api_key=api_key
        )
    return {"ok": True}


@app.delete("/api/memories/{memory_id}")
async def delete_memory(memory_id: str) -> dict[str, Any]:
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")
    ok = await magpie_client.forget_magpie_memory(
        memory_id, base_url=base_url, api_key=api_key
    )
    if not ok:
        raise HTTPException(status_code=404, detail="Memory not found or Magpie unavailable")
    return {"ok": True}


@app.get("/api/mcp/tools")
async def get_mcp_tools() -> dict[str, Any]:
    settings = db.get_all_settings()
    base_url = magpie_client.resolve_base_url(settings.get("magpie_base_url", ""))
    api_key = settings.get("magpie_api_key", "")
    enabled = settings.get("magpie_mcp_enabled", "true") == "true"
    endpoint = settings.get("magpie_mcp_endpoint", "/mcp/magpie/hub/antigravity")
    tools = (
        await magpie_client.list_mcp_tools(
            base_url=base_url, api_key=api_key, mcp_endpoint=endpoint
        )
        if enabled
        else []
    )
    return {
        "enabled": enabled,
        "mcp_url": magpie_client.resolve_mcp_hub_url(base_url, endpoint),
        "tools": [t["function"]["name"] for t in tools],
    }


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
