export type MessageRole = "user" | "assistant" | "system";
export type MessageKind = "chat" | "proactive";

export interface Attachment {
  id?: string;
  name: string;
  url: string;
  mime: string;
  size: number;
}

export interface Message {
  id: number;
  role: MessageRole;
  content: string;
  kind: MessageKind;
  attachments?: Attachment[];
  created_at: string;
}

export type ItemType = "interest" | "goal" | "followup";
export type ItemStatus = "active" | "paused" | "done";

export interface MuseItem {
  id: number;
  type: ItemType;
  title: string;
  detail: string;
  status: ItemStatus;
  needs_search: number;
  next_check_at: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HeartbeatLog {
  id: number;
  status: string;
  summary: string;
  checked_count: number;
  triggered_message_id: number | null;
  created_at: string;
}

export interface MuseSettings {
  companion_name: string;
  persona_prompt: string;
  magpie_base_url: string;
  magpie_api_key: string;
  chat_model: string;
  light_model: string;
  heartbeat_enabled: string;
  heartbeat_interval_minutes: string;
  heartbeat_daily_limit: string;
  notifications_enabled: string;
  magpie_memory_enabled: string;
  magpie_mcp_enabled: string;
  magpie_mcp_endpoint: string;
  [key: string]: string;
}

export interface HealthResponse {
  ok: boolean;
  magpie_url: string;
  heartbeat_enabled: boolean;
  today_heartbeats: number;
}

export interface SettingsResponse {
  settings: MuseSettings;
  resolved_magpie_url: string;
}

export interface ModelsResponse {
  models: string[];
  base_url: string;
}

export interface HeartbeatLogsResponse {
  logs: HeartbeatLog[];
  today_count: number;
  daily_limit: number;
}

export interface HeartbeatRunResponse {
  log: HeartbeatLog;
  proactive_message: Message | null;
}

export interface MagpieMemoryEntry {
  id: string;
  kind: string;
  scope_label: string;
  tags: string[];
  timestamp: string;
  text: string;
  why: string;
}

export interface MemoriesResponse {
  muse_memories: MagpieMemoryEntry[];
  global_memories: MagpieMemoryEntry[];
}

export interface ActiveStream {
  run_id: string;
  content: string;
}

export type ChatStreamEvent =
  | { type: "user_message"; run_id?: string; message: Message }
  | { type: "delta"; run_id?: string; content: string }
  | { type: "done"; run_id?: string; message: Message }
  | { type: "interrupted"; run_id?: string; message: Message | null }
  | { type: "error"; run_id?: string; error: string };
