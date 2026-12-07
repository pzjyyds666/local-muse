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
  interruptChat,
  patchItem,
  promoteMemory,
  runHeartbeat,
  saveSettings,
  sendTestNotification,
  streamChat,
} from "@/lib/api";
import type {
  ActiveStream,
  Attachment,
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
  const [screenClearedAt, setScreenClearedAt] = useState("");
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

  const [activeStreams, setActiveStreams] = useState<ActiveStream[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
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
      setScreenClearedAt(msgData.screen_cleared_at || "");
      setItems(itemList);
      if (msgData.active_streams && msgData.active_streams.length > 0) {
        setActiveStreams(msgData.active_streams);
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

  // Initial bootstrap load (each request updates state immediately without blocking)
  useEffect(() => {
    let active = true;

    fetchMessagesWithStatus(200)
      .then((data) => {
        if (!active) return;
        setMessages(data.messages);
        setScreenClearedAt(data.screen_cleared_at || "");
        if (data.active_streams && data.active_streams.length > 0) {
          setActiveStreams(data.active_streams);
          setIsRecoveringStream(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsInitialLoading(false);
      });

    fetchItems()
      .then((list) => {
        if (active) setItems(list);
      })
      .catch(() => {});

    fetchSettings()
      .then((res) => {
        if (!active) return;
        setSettings((prev) => ({ ...prev, ...res.settings }));
        if (res.resolved_magpie_url) {
          setResolvedMagpieUrl(res.resolved_magpie_url);
        }
      })
      .catch(() => {});

    fetchHealth()
      .then((res) => {
        if (!active) return;
        setResolvedMagpieUrl(res.magpie_url || "");
        setTodayCount(res.today_heartbeats ?? 0);
      })
      .catch(() => {});

    fetchHeartbeatLogs(20)
      .then((res) => {
        if (!active) return;
        setLogs(res.logs || []);
        setTodayCount(res.today_count ?? 0);
        setDailyLimit(res.daily_limit ?? 10);
      })
      .catch(() => {});

    fetchModels()
      .then((res) => {
        if (!active) return;
        const list = res.models || [];
        setModels(list);
        setGatewayOnline(list.length > 0);
        if (res.base_url) {
          setResolvedMagpieUrl(res.base_url);
        }
      })
      .catch(() => {});

    fetchMemories()
      .then((res) => {
        if (!active) return;
        setMuseMemories(res.muse_memories || []);
        setGlobalMemories(res.global_memories || []);
      })
      .catch(() => {});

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
        setScreenClearedAt(data.screen_cleared_at || "");
        if (data.active_streams && data.active_streams.length > 0) {
          setActiveStreams(data.active_streams);
        } else {
          setActiveStreams([]);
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

  const handleSendMessage = async (
    text: string,
    attachments: Attachment[] = []
  ) => {
    let streamId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setActiveStreams((prev) => [...prev, { run_id: streamId, content: "" }]);

    const optimisticId = -Date.now() - Math.floor(Math.random() * 1000);
    const optimisticMsg: Message = {
      id: optimisticId,
      role: "user",
      content: text,
      kind: "chat",
      attachments,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    let accumulated = "";
    let streamError: string | null = null;

    try {
      await streamChat(
        text,
        (event) => {
          if (event.type === "user_message") {
            if (event.run_id) {
              const oldId = streamId;
              streamId = event.run_id;
              setActiveStreams((prev) =>
                prev.map((s) =>
                  s.run_id === oldId ? { ...s, run_id: streamId } : s
                )
              );
            }
            setMessages((prev) =>
              prev.map((m) => (m.id === optimisticId ? event.message : m))
            );
          } else if (event.type === "delta") {
            accumulated += event.content;
            const targetId = event.run_id || streamId;
            setActiveStreams((prev) =>
              prev.map((s) =>
                s.run_id === targetId ? { ...s, content: accumulated } : s
              )
            );
          } else if (event.type === "done" || event.type === "interrupted") {
            const targetId = event.run_id || streamId;
            setActiveStreams((prev) => prev.filter((s) => s.run_id !== targetId));
            if (event.message) {
              setMessages((prev) => [...prev, event.message!]);
            }
            if (event.type === "interrupted") {
              showToast("已停止生成");
            }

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
        },
        { attachments }
      );

      if (streamError) {
        showToast(streamError, "error");
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "发送消息失败，请检查后端或 Magpie 网关",
        "error"
      );
    } finally {
      setActiveStreams((prev) => prev.filter((s) => s.run_id !== streamId));
    }
  };

  const handleInterrupt = async (runId?: string) => {
    try {
      const targetId = runId && !runId.startsWith("local-") ? runId : undefined;
      await interruptChat(targetId);
      if (targetId) {
        setActiveStreams((prev) => prev.filter((s) => s.run_id !== targetId));
      } else {
        setActiveStreams([]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "打断请求失败", "error");
    }
  };

  const handleClearMessages = async () => {
    try {
      const res = await clearMessages();
      setScreenClearedAt(res.screen_cleared_at || new Date().toISOString());
      showToast("已清屏，发言记录仍保留在左侧");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清屏失败", "error");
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
        screenClearedAt={screenClearedAt}
        activeStreams={activeStreams}
        isInitialLoading={isInitialLoading}
        isRunningHeartbeat={isRunningHeartbeat}
        highlightedMessageId={highlightedMessageId}
        leftSidebarCollapsed={leftSidebarCollapsed}
        onSendMessage={handleSendMessage}
        onInterrupt={handleInterrupt}
        onClearMessages={handleClearMessages}
        onRunHeartbeat={handleRunHeartbeat}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        onToggleLeftSidebar={() => setLeftSidebarCollapsed((prev) => !prev)}
        onOpenMobileLeftSidebar={() => setMobileLeftSidebarOpen(true)}
        onShowToast={showToast}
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
