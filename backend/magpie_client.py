"""Magpie gateway, memory, and lightweight web search client."""

from __future__ import annotations

import asyncio
import html
import json
import os
import re
from collections.abc import AsyncIterator
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import httpx

DEFAULT_MAGPIE_URL = "http://127.0.0.1:3425/v1"
MAGPIE_BIN = "/Applications/magpie.app/Contents/MacOS/magpie"
# Magpie Memory 的 project 必须是真实存在的文件夹路径；local_muse 即 Muse 私有记忆的项目目录。
_DEFAULT_MUSE_MEMORY_PROJECT = "/Users/pengdawei/codes/local_muse"
MUSE_MEMORY_PROJECT = (
    os.environ.get("LOCAL_MUSE_MEMORY_PROJECT", "").strip()
    or _DEFAULT_MUSE_MEMORY_PROJECT
)
MUSE_MEMORY_TAG = "muse-only"
_CLI_TIMEOUT_SECONDS = 5.0


def _normalize_v1_url(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    if not url:
        return DEFAULT_MAGPIE_URL
    if "://" not in url:
        url = f"http://{url}"
    if not url.endswith("/v1"):
        url = f"{url}/v1"
    return url


def _format_listen_address(listen: str) -> str:
    addr = listen.strip()
    if not addr:
        return ""
    if "://" in addr:
        return _normalize_v1_url(addr)
    if addr.startswith(":"):
        addr = f"127.0.0.1{addr}"
    elif addr.startswith("0.0.0.0:"):
        addr = f"127.0.0.1:{addr.split(':', 1)[1]}"
    return _normalize_v1_url(f"http://{addr}")


def resolve_base_url(configured_url: str = "") -> str:
    """Resolve the OpenAI-compatible Magpie base URL with /v1 suffix."""
    cleaned = (configured_url or "").strip()
    if cleaned:
        return _normalize_v1_url(cleaned)

    gateway_file = Path.home() / ".config" / "magpie" / "gateway.json"
    try:
        raw = gateway_file.read_text(encoding="utf-8")
        data = json.loads(raw)
        if isinstance(data, dict):
            url_val = data.get("url")
            if isinstance(url_val, str) and url_val.strip():
                return _normalize_v1_url(url_val)
            listen_val = data.get("listen")
            if isinstance(listen_val, str) and listen_val.strip():
                resolved = _format_listen_address(listen_val)
                if resolved:
                    return resolved
            port_val = data.get("port")
            if isinstance(port_val, int) or (
                isinstance(port_val, str) and port_val.strip().isdigit()
            ):
                return f"http://127.0.0.1:{int(port_val)}/v1"
    except (FileNotFoundError, PermissionError, OSError, json.JSONDecodeError, ValueError):
        pass

    return DEFAULT_MAGPIE_URL


def _build_headers(api_key: str = "") -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    key = (api_key or "").strip()
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


async def list_models(base_url: str, api_key: str = "") -> list[str]:
    """Fetch available model IDs from {base_url}/models. Returns [] on error."""
    resolved = resolve_base_url(base_url)
    url = f"{resolved}/models"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(url, headers=_build_headers(api_key))
            resp.raise_for_status()
            payload = resp.json()
    except Exception:
        return []

    model_ids: list[str] = []
    items = []
    if isinstance(payload, dict):
        if isinstance(payload.get("data"), list):
            items = payload["data"]
        elif isinstance(payload.get("models"), list):
            items = payload["models"]
    elif isinstance(payload, list):
        items = payload

    for entry in items:
        if isinstance(entry, dict):
            mid = entry.get("id") or entry.get("name")
            if isinstance(mid, str) and mid.strip():
                model_ids.append(mid.strip())
        elif isinstance(entry, str) and entry.strip():
            model_ids.append(entry.strip())

    return sorted(set(model_ids))


async def stream_chat(
    messages: list[dict],
    model: str,
    base_url: str,
    api_key: str = "",
) -> AsyncIterator[str]:
    """Stream chat completion content deltas from Magpie gateway."""
    resolved = resolve_base_url(base_url)
    url = f"{resolved}/chat/completions"
    payload = {
        "model": model,
        "messages": messages,
        "stream": True,
    }
    timeout = httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream(
                "POST",
                url,
                headers=_build_headers(api_key),
                json=payload,
            ) as resp:
                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", errors="replace").strip()
                    raise RuntimeError(
                        f"Magpie HTTP {resp.status_code} error from {url}: {body[:300]}"
                    )

                async for raw_line in resp.aiter_lines():
                    line = raw_line.strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue

                    if isinstance(chunk, dict) and chunk.get("error"):
                        err = chunk["error"]
                        if isinstance(err, dict):
                            msg = err.get("message") or json.dumps(err, ensure_ascii=False)
                        else:
                            msg = str(err)
                        raise RuntimeError(f"Magpie stream error: {msg}")

                    choices = chunk.get("choices") if isinstance(chunk, dict) else None
                    if not isinstance(choices, list) or not choices:
                        continue
                    delta = choices[0].get("delta") if isinstance(choices[0], dict) else None
                    if isinstance(delta, dict):
                        content = delta.get("content")
                        if isinstance(content, str) and content:
                            yield content
    except RuntimeError:
        raise
    except httpx.RequestError as exc:
        raise RuntimeError(
            f"Failed to connect to Magpie gateway at {resolved}: {exc}"
        ) from exc
    except Exception as exc:
        raise RuntimeError(f"Unexpected streaming error: {exc}") from exc


def _extract_json_dict(raw_text: str) -> dict | None:
    text = raw_text.strip()
    if not text:
        return None

    fence_match = re.match(
        r"^```(?:json)?\s*\n?(.*?)\n?```$",
        text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if fence_match:
        text = fence_match.group(1).strip()

    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        pass

    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(text[start : end + 1])
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
    return None


async def complete_json(
    messages: list[dict],
    model: str,
    base_url: str,
    api_key: str = "",
) -> dict | None:
    """Request a non-streaming completion and safely parse a JSON dict."""
    resolved = resolve_base_url(base_url)
    url = f"{resolved}/chat/completions"
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
    }
    timeout = httpx.Timeout(connect=10.0, read=60.0, write=10.0, pool=10.0)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=_build_headers(api_key), json=payload)
            resp.raise_for_status()
            data = resp.json()
    except Exception:
        return None

    try:
        choices = data.get("choices") or []
        content = choices[0]["message"]["content"]
        if not isinstance(content, str):
            return None
        return _extract_json_dict(content)
    except Exception:
        return None


def _resolve_mcp_memory_url(base_url: str = "") -> str:
    resolved = resolve_base_url(base_url).rstrip("/")
    if resolved.endswith("/v1"):
        resolved = resolved[:-3]
    return f"{resolved}/mcp/magpie/memory"


def resolve_mcp_hub_url(base_url: str = "", configured_endpoint: str = "") -> str:
    """Resolve the Magpie MCP Hub JSON-RPC endpoint URL."""
    ep = (configured_endpoint or "").strip()
    if ep.startswith("http://") or ep.startswith("https://"):
        return ep.rstrip("/")
    resolved = resolve_base_url(base_url).rstrip("/")
    if resolved.endswith("/v1"):
        resolved = resolved[:-3]
    if not ep:
        ep = "/mcp/magpie/hub/antigravity"
    if not ep.startswith("/"):
        ep = f"/{ep}"
    return f"{resolved}{ep}"


async def _post_mcp_jsonrpc(
    url: str,
    method: str,
    params: dict | None = None,
    api_key: str = "",
    timeout: float = _CLI_TIMEOUT_SECONDS,
) -> dict | None:
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    key = (api_key or "").strip()
    if key:
        headers["Authorization"] = f"Bearer {key}"

    body: dict[str, object] = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params or {},
    }
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=body)
            if resp.status_code >= 400:
                return None
            content_type = resp.headers.get("content-type", "").lower()
            if "text/event-stream" in content_type:
                for raw_line in resp.text.splitlines():
                    line = raw_line.strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if not data_str or data_str == "[DONE]":
                        continue
                    try:
                        parsed = json.loads(data_str)
                        if isinstance(parsed, dict) and (
                            "result" in parsed or "error" in parsed
                        ):
                            return parsed
                    except json.JSONDecodeError:
                        continue
                return None
            parsed = resp.json()
            return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _extract_mcp_text(payload: dict) -> str | None:
    if not isinstance(payload, dict) or payload.get("error"):
        return None
    result = payload.get("result")
    if not isinstance(result, dict) or result.get("isError"):
        return None
    content = result.get("content")
    if not isinstance(content, list):
        return ""
    texts: list[str] = []
    for item in content:
        if isinstance(item, dict) and item.get("type") == "text":
            txt = item.get("text")
            if isinstance(txt, str) and txt.strip():
                texts.append(txt.strip())
    return "\n".join(texts)


async def _call_magpie_memory_mcp(
    tool_name: str,
    arguments: dict,
    base_url: str = "",
    api_key: str = "",
) -> str | None:
    """Invoke a Magpie Memory MCP tool over HTTP JSON-RPC 2.0."""
    url = _resolve_mcp_memory_url(base_url)
    payload = await _post_mcp_jsonrpc(
        url=url,
        method="tools/call",
        params={"name": tool_name, "arguments": arguments},
        api_key=api_key,
        timeout=_CLI_TIMEOUT_SECONDS,
    )
    if payload is None:
        return None
    return _extract_mcp_text(payload)


def _sanitize_tool_schema(schema: object) -> dict:
    if not isinstance(schema, dict):
        return {"type": "object", "properties": {}}
    cleaned = dict(schema)
    if "type" not in cleaned:
        cleaned["type"] = "object"
    if cleaned.get("type") == "object" and "properties" not in cleaned:
        cleaned["properties"] = {}
    return cleaned


async def list_mcp_tools(
    base_url: str = "",
    api_key: str = "",
    mcp_endpoint: str = "",
) -> list[dict]:
    """Fetch Magpie Hub MCP tools formatted as OpenAI function-calling tools."""
    url = resolve_mcp_hub_url(base_url, mcp_endpoint)
    payload = await _post_mcp_jsonrpc(
        url=url,
        method="tools/list",
        params={},
        api_key=api_key,
        timeout=5.0,
    )
    if not isinstance(payload, dict) or payload.get("error"):
        return []
    raw_tools = (payload.get("result") or {}).get("tools")
    if not isinstance(raw_tools, list):
        return []

    openai_tools: list[dict] = []
    for tool in raw_tools:
        if not isinstance(tool, dict):
            continue
        name = str(tool.get("name") or "").strip()
        if not name or name == "run_code":
            continue
        desc = str(tool.get("description") or "").strip()
        if len(desc) > 512:
            desc = desc[:509] + "..."
        params = _sanitize_tool_schema(tool.get("inputSchema"))
        openai_tools.append(
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": desc,
                    "parameters": params,
                },
            }
        )
    return openai_tools


async def call_mcp_tool(
    tool_name: str,
    arguments: dict | None = None,
    base_url: str = "",
    api_key: str = "",
    mcp_endpoint: str = "",
    max_chars: int = 12000,
) -> str:
    """Execute a tool on Magpie MCP Hub and return concise text output."""
    url = resolve_mcp_hub_url(base_url, mcp_endpoint)
    payload = await _post_mcp_jsonrpc(
        url=url,
        method="tools/call",
        params={"name": tool_name, "arguments": arguments or {}},
        api_key=api_key,
        timeout=30.0,
    )
    if payload is None:
        return f"Tool '{tool_name}' failed: Magpie MCP endpoint unreachable or timed out."
    if payload.get("error"):
        return f"Tool '{tool_name}' error: {payload['error']}"
    result = payload.get("result")
    if isinstance(result, dict):
        content = result.get("content")
        texts: list[str] = []
        if isinstance(content, list):
            for item in content:
                if isinstance(item, dict):
                    txt = item.get("text")
                    if isinstance(txt, str) and txt.strip():
                        texts.append(txt.strip())
                    elif item.get("type") and item.get("data"):
                        texts.append(f"[{item.get('type')} data returned]")
        output = "\n".join(texts).strip()
        if not output:
            output = json.dumps(result, ensure_ascii=False)
        if len(output) > max_chars:
            output = output[:max_chars] + "\n...(truncated)"
        return output
    return json.dumps(payload, ensure_ascii=False)[:max_chars]


async def complete_with_tools(
    messages: list[dict],
    tools: list[dict],
    model: str,
    base_url: str,
    api_key: str = "",
) -> dict:
    """Non-streaming completion supporting OpenAI tool_calls."""
    resolved = resolve_base_url(base_url)
    url = f"{resolved}/chat/completions"
    payload = {
        "model": model,
        "messages": messages,
        "tools": tools,
        "tool_choice": "auto",
        "stream": False,
    }
    timeout = httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(url, headers=_build_headers(api_key), json=payload)
        if resp.status_code >= 400:
            body = resp.text.strip()
            raise RuntimeError(f"Magpie HTTP {resp.status_code}: {body[:300]}")
        data = resp.json()

    choices = data.get("choices") or []
    if not choices:
        return {"content": "", "tool_calls": []}
    msg = choices[0].get("message") or {}
    content = msg.get("content") or ""
    tool_calls = msg.get("tool_calls") or []
    return {
        "content": content if isinstance(content, str) else "",
        "tool_calls": tool_calls if isinstance(tool_calls, list) else [],
    }


async def search_magpie_memory(
    query: str = "",
    limit: int = 5,
    kind: str | None = None,
    scope: str = "all",
    project: str | None = None,
    tags: list[str] | None = None,
    base_url: str = "",
    api_key: str = "",
) -> str:
    """Query Magpie Memory via HTTP MCP, returning '' gracefully on failure."""
    arguments: dict[str, object] = {
        "limit": max(1, min(50, int(limit))),
        "scope": scope or "all",
    }
    clean_query = (query or "").strip()
    if clean_query:
        arguments["query"] = clean_query
    if kind and kind.strip():
        arguments["kind"] = kind.strip()
    if project and project.strip():
        arguments["project"] = project.strip()
    if tags:
        clean_tags = [t.strip() for t in tags if t and t.strip()]
        if clean_tags:
            arguments["tags"] = clean_tags

    result = await _call_magpie_memory_mcp(
        "memory_search",
        arguments,
        base_url=base_url,
        api_key=api_key,
    )
    if not result:
        return ""
    return result


async def save_magpie_memory(
    text: str,
    kind: str = "fact",
    tags: list[str] | None = None,
    scope: str = "global",
    project: str | None = None,
    why: str | None = None,
    base_url: str = "",
    api_key: str = "",
) -> bool:
    """Save a memory entry via Magpie Memory HTTP MCP, returning False gracefully on failure."""
    clean_text = (text or "").strip()
    if not clean_text:
        return False
    arguments: dict[str, object] = {
        "text": clean_text,
        "kind": kind or "fact",
        "scope": scope or "global",
    }
    if project and project.strip():
        arguments["project"] = project.strip()
    if why and why.strip():
        arguments["why"] = why.strip()
    if tags:
        clean_tags = [t.strip() for t in tags if t and t.strip()]
        if clean_tags:
            arguments["tags"] = clean_tags
    result = await _call_magpie_memory_mcp(
        "memory_save",
        arguments,
        base_url=base_url,
        api_key=api_key,
    )
    return result is not None


async def forget_magpie_memory(
    memory_id: str,
    base_url: str = "",
    api_key: str = "",
) -> bool:
    """Forget/archive a Magpie Memory entry by its ID."""
    clean_id = (memory_id or "").strip()
    if not clean_id:
        return False
    result = await _call_magpie_memory_mcp(
        "memory_forget",
        {"id": clean_id},
        base_url=base_url,
        api_key=api_key,
    )
    return result is not None


_MEMORY_LINE_RE = re.compile(
    r"^\[(m_[a-zA-Z0-9_-]+)\]\s+([^,]+),\s*([^,]+),(?:(?:\s*#[^\s,]+)+,)?\s*(\S+?):\s+(.+)$"
)


def parse_memory_entries(raw_text: str) -> list[dict]:
    """Parse Magpie memory_search output lines into structured dicts for UI."""
    entries: list[dict] = []
    for raw_line in (raw_text or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("(looked in:"):
            continue
        m = _MEMORY_LINE_RE.match(line)
        if not m:
            continue
        mem_id, kind, scope_label, timestamp, rest = m.groups()
        tags = re.findall(r"#([^\s,]+)", line.split(timestamp, 1)[0])
        text = rest.strip()
        why = ""
        why_idx = text.rfind(" (why: ")
        if why_idx != -1 and text.endswith(")"):
            why = text[why_idx + 7 : -1].strip()
            text = text[:why_idx].strip()
        entries.append(
            {
                "id": mem_id,
                "kind": kind.strip(),
                "scope_label": scope_label.strip(),
                "tags": tags,
                "timestamp": timestamp.strip(),
                "text": text,
                "why": why,
            }
        )
    return entries


class _DuckDuckGoParser(HTMLParser):
    """Lightweight parser for DuckDuckGo HTML and Lite search results."""

    def __init__(self) -> None:
        super().__init__()
        self.results: list[dict[str, str]] = []
        self._in_title = False
        self._title_depth = 0
        self._in_snippet = False
        self._snippet_depth = 0
        self._current_title: list[str] = []
        self._current_url: str = ""
        self._current_snippet: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        cls = attr_map.get("class") or ""
        classes = set(cls.split())

        if self._in_title:
            self._title_depth += 1
        elif tag == "a" and ("result__a" in classes or "result-link" in classes):
            self._in_title = True
            self._title_depth = 1
            self._current_title = []
            self._current_url = attr_map.get("href") or ""

        if self._in_snippet:
            self._snippet_depth += 1
        elif "result__snippet" in classes or "result-snippet" in classes:
            self._in_snippet = True
            self._snippet_depth = 1
            self._current_snippet = []

    def handle_endtag(self, tag: str) -> None:
        if self._in_title:
            self._title_depth -= 1
            if self._title_depth <= 0:
                self._in_title = False
                title = " ".join("".join(self._current_title).split())
                url = _clean_ddg_url(self._current_url)
                if title:
                    self.results.append({"title": title, "url": url, "snippet": ""})

        if self._in_snippet:
            self._snippet_depth -= 1
            if self._snippet_depth <= 0:
                self._in_snippet = False
                snippet = " ".join("".join(self._current_snippet).split())
                if snippet and self.results and not self.results[-1]["snippet"]:
                    self.results[-1]["snippet"] = snippet

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self._current_title.append(data)
        if self._in_snippet:
            self._current_snippet.append(data)


def _clean_ddg_url(raw_href: str) -> str:
    href = html.unescape(raw_href.strip())
    if href.startswith("//"):
        href = f"https:{href}"
    parsed = urlparse(href)
    if "duckduckgo.com" in parsed.netloc and parsed.path.startswith("/l/"):
        uddg = parse_qs(parsed.query).get("uddg")
        if uddg:
            return unquote(uddg[0])
    return href


async def _fetch_ddg_results(query: str, max_results: int) -> list[dict[str, str]]:
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        )
    }
    endpoints = (
        "https://html.duckduckgo.com/html/",
        "https://lite.duckduckgo.com/lite/",
    )
    timeout = httpx.Timeout(connect=6.0, read=10.0, write=6.0, pool=6.0)
    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        headers=headers,
    ) as client:
        for endpoint in endpoints:
            try:
                resp = await client.get(endpoint, params={"q": query})
                if resp.status_code >= 400:
                    continue
                parser = _DuckDuckGoParser()
                parser.feed(resp.text)
                if parser.results:
                    return parser.results[:max_results]
            except Exception:
                continue
    return []


async def web_search(query: str, max_results: int = 4) -> str:
    """Search the web via Magpie MCP search tool if available, else DuckDuckGo HTML/Lite."""
    clean_query = (query or "").strip()
    if not clean_query:
        return ""

    try:
        mcp_res = await call_mcp_tool(
            "minimax__web_search",
            {"query": clean_query},
            max_chars=4000,
        )
        if (
            mcp_res
            and not mcp_res.startswith("Tool 'minimax__web_search' failed:")
            and not mcp_res.startswith("Tool 'minimax__web_search' error:")
        ):
            return mcp_res
    except Exception:
        pass

    limit = max(1, int(max_results))
    try:
        results = await _fetch_ddg_results(clean_query, limit)
        if not results:
            return ""
        lines: list[str] = []
        for idx, item in enumerate(results, start=1):
            title = item.get("title", "").strip()
            snippet = item.get("snippet", "").strip()
            url = item.get("url", "").strip()
            entry = f"{idx}. {title}"
            if snippet:
                entry += f" — {snippet}"
            if url:
                entry += f" ({url})"
            lines.append(entry)
        return "\n".join(lines)
    except Exception:
        return ""
