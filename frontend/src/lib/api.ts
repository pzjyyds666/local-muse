import type {
  ChatStreamEvent,
  HealthResponse,
  HeartbeatLogsResponse,
  HeartbeatRunResponse,
  ItemStatus,
  MagpieMemoryEntry,
  MemoriesResponse,
  Message,
  ModelsResponse,
  MuseItem,
  MuseSettings,
  SettingsResponse,
} from "./types";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
      else if (data?.error) detail = String(data.error);
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/health");
}

export interface MessagesWithStatus {
  messages: Message[];
  active_stream?: { content: string } | null;
}

export async function fetchMessagesWithStatus(
  limit = 100
): Promise<MessagesWithStatus> {
  const data = await requestJson<MessagesWithStatus>(
    `/api/messages?limit=${limit}`
  );
  return {
    messages: data.messages || [],
    active_stream: data.active_stream ?? null,
  };
}

export async function fetchMessages(limit = 100): Promise<Message[]> {
  const data = await fetchMessagesWithStatus(limit);
  return data.messages;
}

export async function clearMessages(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/api/messages", { method: "DELETE" });
}

export async function fetchItems(): Promise<MuseItem[]> {
  const data = await requestJson<{ items: MuseItem[] }>("/api/items");
  return data.items || [];
}

export async function patchItem(
  itemId: number,
  patch: Partial<{
    status: ItemStatus;
    title: string;
    detail: string;
    needs_search: number;
  }>
): Promise<MuseItem> {
  const data = await requestJson<{ item: MuseItem }>(`/api/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  return data.item;
}

export async function deleteItem(itemId: number): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/api/items/${itemId}`, {
    method: "DELETE",
  });
}

export async function fetchSettings(): Promise<SettingsResponse> {
  return requestJson<SettingsResponse>("/api/settings");
}

export async function saveSettings(
  patch: Partial<MuseSettings>
): Promise<{ settings: MuseSettings }> {
  return requestJson<{ settings: MuseSettings }>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export async function fetchModels(): Promise<ModelsResponse> {
  return requestJson<ModelsResponse>("/api/models");
}

export async function runHeartbeat(): Promise<HeartbeatRunResponse> {
  return requestJson<HeartbeatRunResponse>("/api/heartbeat/run", {
    method: "POST",
  });
}

export async function fetchHeartbeatLogs(
  limit = 20
): Promise<HeartbeatLogsResponse> {
  return requestJson<HeartbeatLogsResponse>(
    `/api/heartbeat/logs?limit=${limit}`
  );
}

export async function sendTestNotification(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/api/notify/test", {
    method: "POST",
  });
}

export async function fetchMemories(): Promise<MemoriesResponse> {
  return requestJson<MemoriesResponse>("/api/memories");
}

export async function promoteMemory(
  entry: Pick<MagpieMemoryEntry, "id" | "text" | "kind" | "tags">
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/api/memories/promote", {
    method: "POST",
    body: JSON.stringify(entry),
  });
}

export async function forgetMemory(
  memoryId: string
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    `/api/memories/${encodeURIComponent(memoryId)}`,
    { method: "DELETE" }
  );
}

export async function streamChat(
  message: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
    signal,
  });

  if (!res.ok) {
    let detail = `对话请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
      else if (data?.error) detail = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }

  if (!res.body) {
    throw new Error("未收到流式响应体");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processChunk = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload) as ChatStreamEvent;
      onEvent(parsed);
    } catch {
      // ignore malformed SSE chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // Split on double newline (\n\n or \r\n\r\n)
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) {
        processChunk(part);
      }
    }
  }

  if (buffer.trim()) {
    processChunk(buffer);
  }
}
