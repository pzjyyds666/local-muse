"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import ChatPane from "@/components/ChatPane";
import HistorySidebar from "@/components/HistorySidebar";
import SettingsDrawer from "@/components/SettingsDrawer";
import Sidebar from "@/components/Sidebar";
import {
  clearMessages,
  deleteItem,
  fetchHealth,
  fetchHeartbeatLogs,
  fetchItems,
  fetchMemories,
  fetchMessagesWithStatus,
  fetchModels,
  fetchSettings,
  forgetMemory,
  patchItem,
  promoteMemory,
  runHeartbeat,
  saveSettings,
  sendTestNotification,
  streamChat,
} from "@/lib/api";
import type {
  HeartbeatLog,
  ItemStatus,
  MagpieMemoryEntry,
  Message,
  MuseItem,
  MuseSettings,
} from "@/lib/types";

const DEFAULT_SETTINGS: MuseSettings = {
  companion_name: "Muse",
  persona_prompt: "",
  magpie_base_url: "",
  magpie_api_key: "",
  chat_model: "",
  light_model: "",
  heartbeat_enabled: "true",
  heartbeat_interval_minutes: "120",
  heartbeat_daily_limit: "10",
  notifications_enabled: "true",
  magpie_memory_enabled: "true",
  magpie_mcp_enabled: "true",
  magpie_mcp_endpoint: "/mcp/magpie/hub/antigravity",
};

export default function HomePage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [items, setItems] = useState<MuseItem[]>([]);
  const [logs, setLogs] = useState<HeartbeatLog[]>([]);
  const [museMemories, setMuseMemories] = useState<MagpieMemoryEntry[]>([]);
  const [globalMemories, setGlobalMemories] = useState<MagpieMemoryEntry[]>([]);
  const [todayCount, setTodayCount] = useState(0);
  const [dailyLimit, setDailyLimit] = useState(10);

  const [settings, setSettings] = useState<MuseSettings>(DEFAULT_SETTINGS);
  const [resolvedMagpieUrl, setResolvedMagpieUrl] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [gatewayOnline, setGatewayOnline] = useState(false);

  const [streamingContent, setStreamingContent] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isRecoveringStream, setIsRecoveringStream] = useState(false);
  const [isRunningHeartbeat, setIsRunningHeartbeat] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [mobileLeftSidebarOpen, setMobileLeftSidebarOpen] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<number | null>(
    null
  );
  const [toast, setToast] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (text: string, type: "info" | "error" = "info") => {
      setToast({ type, text });
      const t = setTimeout(() => setToast(null), 4000);
      timersRef.current.push(t);
    },
    []
  );

  const refreshMessagesAndItems = useCallback(async () => {
    try {
      const [msgData, itemList] = await Promise.all([
        fetchMessagesWithStatus(200),
        fetchItems(),
      ]);
      setMessages(msgData.messages);
      setItems(itemList);
      if (msgData.active_stream) {
        setStreamingContent(msgData.active_stream.content);
        setIsStreaming(true);
        setIsRecoveringStream(true);
      }
    } catch {
      // silent background refresh failure
    }
  }, []);

  const refreshLogs = useCallback(async () => {
    try {
      const data = await fetchHeartbeatLogs(20);
      setLogs(data.logs || []);
      setTodayCount(data.today_count ?? 0);
      setDailyLimit(data.daily_limit ?? 10);
    } catch {
      // ignore
    }
  }, []);

  const refreshMemories = useCallback(async () => {
    try {
      const data = await fetchMemories();
      setMuseMemories(data.muse_memories || []);
      setGlobalMemories(data.global_memories || []);
    } catch {
      // ignore
    }
  }, []);

  const refreshModels = useCallback(async (): Promise<string[]> => {
    const res = await fetchModels();
    const list = res.models || [];
    setModels(list);
    if (res.base_url) {
      setResolvedMagpieUrl(res.base_url);
    }
    setGatewayOnline(list.length > 0);
    return list;
  }, []);

  // Initial bootstrap load
  useEffect(() => {
    let active = true;
    const loadAll = async () => {
      const [
        healthRes,
        settingsRes,
        msgsRes,
        itemsRes,
        logsRes,
        modelsRes,
        memoriesRes,
      ] = await Promise.allSettled([
        fetchHealth(),
        fetchSettings(),
        fetchMessagesWithStatus(200),
        fetchItems(),
        fetchHeartbeatLogs(20),
        fetchModels(),
        fetchMemories(),
      ]);

      if (!active) return;

      if (healthRes.status === "fulfilled") {
        setResolvedMagpieUrl(healthRes.value.magpie_url || "");
        setTodayCount(healthRes.value.today_heartbeats ?? 0);
      }
      if (settingsRes.status === "fulfilled") {
        setSettings((prev) => ({ ...prev, ...settingsRes.value.settings }));
        if (settingsRes.value.resolved_magpie_url) {
          setResolvedMagpieUrl(settingsRes.value.resolved_magpie_url);
        }
      }
      if (msgsRes.status === "fulfilled") {
        setMessages(msgsRes.value.messages);
        if (msgsRes.value.active_stream) {
          setStreamingContent(msgsRes.value.active_stream.content);
          setIsStreaming(true);
          setIsRecoveringStream(true);
        }
      }
      if (itemsRes.status === "fulfilled") {
        setItems(itemsRes.value);
      }
      if (logsRes.status === "fulfilled") {
        setLogs(logsRes.value.logs || []);
        setTodayCount(logsRes.value.today_count ?? 0);
        setDailyLimit(logsRes.value.daily_limit ?? 10);
      }
      if (modelsRes.status === "fulfilled") {
        const list = modelsRes.value.models || [];
        setModels(list);
        setGatewayOnline(list.length > 0);
        if (modelsRes.value.base_url) {
          setResolvedMagpieUrl(modelsRes.value.base_url);
        }
      }
      if (memoriesRes.status === "fulfilled") {
        setMuseMemories(memoriesRes.value.muse_memories || []);
        setGlobalMemories(memoriesRes.value.global_memories || []);
      }
    };

    loadAll();

    // Poll messages and items every 30s so background heartbeat messages show up live
    const intervalId = setInterval(() => {
      refreshMessagesAndItems();
    }, 30000);

    return () => {
      active = false;
      clearInterval(intervalId);
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current = [];
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, [refreshMessagesAndItems]);

  // Poll active background generation after a page refresh until completion
  useEffect(() => {
    if (!isRecoveringStream) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const data = await fetchMessagesWithStatus(200);
        if (!active) return;
        setMessages(data.messages);
        if (data.active_stream) {
          setStreamingContent(data.active_stream.content);
          setIsStreaming(true);
        } else {
          setStreamingContent(null);
          setIsStreaming(false);
          setIsRecoveringStream(false);
          const t = setTimeout(() => {
            fetchItems()
              .then(setItems)
              .catch(() => {});
          }, 2000);
          timersRef.current.push(t);
        }
      } catch {
        // ignore transient error
      }
    }, 1200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isRecoveringStream]);

  const handleJumpToMessage = useCallback((messageId: number) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId(null);
    }, 2200);
  }, []);

  const handleSendMessage = async (text: string) => {
    if (isStreaming) return;
    setIsStreaming(true);
    setStreamingContent("");

    const optimisticId = -Date.now();
    const optimisticMsg: Message = {
      id: optimisticId,
      role: "user",
      content: text,
      kind: "chat",
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    let accumulated = "";
    let streamError: string | null = null;

    try {
      await streamChat(text, (event) => {
        if (event.type === "user_message") {
          setMessages((prev) =>
            prev.map((m) => (m.id === optimisticId ? event.message : m))
          );
        } else if (event.type === "delta") {
          accumulated += event.content;
          setStreamingContent(accumulated);
        } else if (event.type === "done") {
          setStreamingContent(null);
          setMessages((prev) => [...prev, event.message]);

          // Schedule silent refreshes of /api/items at 2.5s and 5s
          const t1 = setTimeout(() => {
            fetchItems()
              .then(setItems)
              .catch(() => {});
          }, 2500);
          const t2 = setTimeout(() => {
            fetchItems()
              .then(setItems)
              .catch(() => {});
            refreshMemories();
          }, 5000);
          timersRef.current.push(t1, t2);
        } else if (event.type === "error") {
          streamError = event.error || "对话生成出错";
        }
      });

      if (streamError) {
        showToast(streamError, "error");
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "发送消息失败，请检查后端或 Magpie 网关",
        "error"
      );
    } finally {
      setStreamingContent(null);
      setIsStreaming(false);
    }
  };

  const handleClearMessages = async () => {
    try {
      await clearMessages();
      setMessages([]);
      showToast("已归档旧对话，开始新对话");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "新开对话失败", "error");
    }
  };

  const handleRunHeartbeat = async () => {
    setIsRunningHeartbeat(true);
    try {
      const res = await runHeartbeat();
      if (res.proactive_message) {
        setMessages((prev) => [...prev, res.proactive_message!]);
        showToast("巡检完成，伙伴发送了一条主动跟进");
      } else {
        showToast(res.log?.summary || "巡检完成，暂无需要提醒的新进展");
      }
      await Promise.allSettled([refreshLogs(), fetchItems().then(setItems)]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "巡检执行失败", "error");
    } finally {
      setIsRunningHeartbeat(false);
    }
  };

  const handleUpdateItem = async (
    itemId: number,
    patch: Partial<{ status: ItemStatus; needs_search: number }>
  ) => {
    try {
      const updated = await patchItem(itemId, patch);
      setItems((prev) => prev.map((it) => (it.id === itemId ? updated : it)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "更新条目失败", "error");
    }
  };

  const handleDeleteItem = async (itemId: number) => {
    try {
      await deleteItem(itemId);
      setItems((prev) => prev.filter((it) => it.id !== itemId));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除条目失败", "error");
    }
  };

  const handleSaveSettings = async (patch: Partial<MuseSettings>) => {
    const res = await saveSettings(patch);
    setSettings((prev) => ({ ...prev, ...res.settings }));
    const [settingsInfo] = await Promise.allSettled([
      fetchSettings(),
      refreshModels(),
      refreshLogs(),
    ]);
    if (settingsInfo.status === "fulfilled") {
      setResolvedMagpieUrl(settingsInfo.value.resolved_magpie_url || "");
    }
    showToast("设置已保存");
  };

  const handleTestNotification = async () => {
    const res = await sendTestNotification();
    return Boolean(res.ok);
  };

  const handlePromoteMemory = async (entry: MagpieMemoryEntry) => {
    try {
      await promoteMemory(entry);
      await refreshMemories();
      showToast("已同步到 Magpie 全局记忆");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步记忆失败", "error");
    }
  };

  const handleForgetMemory = async (memoryId: string) => {
    try {
      await forgetMemory(memoryId);
      await refreshMemories();
      showToast("已遗忘该条记忆");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除记忆失败", "error");
    }
  };

  return (
    <main className="relative flex h-screen w-screen overflow-hidden bg-[#FAF8F5]">
      <HistorySidebar
        messages={messages}
        activeMessageId={highlightedMessageId}
        onJumpToMessage={handleJumpToMessage}
        collapsed={leftSidebarCollapsed}
        onToggleCollapse={() => setLeftSidebarCollapsed((prev) => !prev)}
        mobileOpen={mobileLeftSidebarOpen}
        onCloseMobile={() => setMobileLeftSidebarOpen(false)}
      />

      <ChatPane
        companionName={settings.companion_name || "Muse"}
        magpieUrl={resolvedMagpieUrl}
        modelsCount={models.length}
        gatewayOnline={gatewayOnline}
        messages={messages}
        streamingContent={streamingContent}
        isStreaming={isStreaming}
        isRunningHeartbeat={isRunningHeartbeat}
        highlightedMessageId={highlightedMessageId}
        leftSidebarCollapsed={leftSidebarCollapsed}
        onSendMessage={handleSendMessage}
        onClearMessages={handleClearMessages}
        onRunHeartbeat={handleRunHeartbeat}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        onToggleLeftSidebar={() => setLeftSidebarCollapsed((prev) => !prev)}
        onOpenMobileLeftSidebar={() => setMobileLeftSidebarOpen(true)}
      />

      <Sidebar
        items={items}
        logs={logs}
        museMemories={museMemories}
        globalMemories={globalMemories}
        todayCount={todayCount}
        dailyLimit={dailyLimit}
        onUpdateItem={handleUpdateItem}
        onDeleteItem={handleDeleteItem}
        onRefreshLogs={refreshLogs}
        onRefreshMemories={refreshMemories}
        onPromoteMemory={handlePromoteMemory}
        onForgetMemory={handleForgetMemory}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        resolvedMagpieUrl={resolvedMagpieUrl}
        models={models}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
        onRefreshModels={refreshModels}
        onTestNotification={handleTestNotification}
      />

      {toast && (
        <div
          className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border px-4 py-2 text-xs font-medium shadow-md transition ${
            toast.type === "error"
              ? "border-[#E9B8AE] bg-[#FDF3F0] text-[#B4533C]"
              : "border-[#DDD4C7] bg-white text-[#24201C]"
          }`}
        >
          {toast.text}
        </div>
      )}
    </main>
  );
}
