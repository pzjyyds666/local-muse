"use client";

import React, { useState } from "react";
import {
  ArrowUpRight,
  Check,
  Clock,
  Globe,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  HeartbeatLog,
  ItemStatus,
  ItemType,
  MagpieMemoryEntry,
  MuseItem,
} from "@/lib/types";

type SidebarTab = ItemType | "memories" | "heartbeat_logs";

interface SidebarProps {
  items: MuseItem[];
  logs: HeartbeatLog[];
  museMemories: MagpieMemoryEntry[];
  globalMemories: MagpieMemoryEntry[];
  todayCount: number;
  dailyLimit: number;
  onUpdateItem: (
    itemId: number,
    patch: Partial<{ status: ItemStatus; needs_search: number }>
  ) => Promise<void>;
  onDeleteItem: (itemId: number) => Promise<void>;
  onRefreshLogs: () => Promise<void>;
  onRefreshMemories: () => Promise<void>;
  onPromoteMemory: (entry: MagpieMemoryEntry) => Promise<void>;
  onForgetMemory: (memoryId: string) => Promise<void>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const TABS: { key: SidebarTab; label: string }[] = [
  { key: "followup", label: "跟进点" },
  { key: "goal", label: "目标" },
  { key: "interest", label: "兴趣" },
  { key: "memories", label: "记忆" },
  { key: "heartbeat_logs", label: "巡检" },
];

const STATUS_META: Record<
  ItemStatus,
  { label: string; className: string }
> = {
  active: {
    label: "进行中",
    className: "border-[#C7DFD4] bg-[#EFF6F3] text-[#3D6B59]",
  },
  paused: {
    label: "已暂停",
    className: "border-[#EAD4A8] bg-[#FEF8EA] text-[#A16207]",
  },
  done: {
    label: "已完成",
    className: "border-[#E3DDD2] bg-[#F4EFE7] text-[#8B8379]",
  },
};

const LOG_STATUS_LABELS: Record<string, string> = {
  ok: "已巡检",
  notified: "已主动提醒",
  idle: "暂无待办",
  skipped_budget: "已达今日上限",
  no_model: "未配置模型",
  error: "巡检异常",
};

function formatShortTime(iso: string | null): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function Sidebar({
  items,
  logs,
  museMemories,
  globalMemories,
  todayCount,
  dailyLimit,
  onUpdateItem,
  onDeleteItem,
  onRefreshLogs,
  onRefreshMemories,
  onPromoteMemory,
  onForgetMemory,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>("followup");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyMemId, setBusyMemId] = useState<string | null>(null);
  const [refreshingLogs, setRefreshingLogs] = useState(false);
  const [refreshingMemories, setRefreshingMemories] = useState(false);

  const countActiveByType = (type: ItemType) =>
    items.filter((i) => i.type === type && i.status === "active").length;

  const filteredItems =
    activeTab === "heartbeat_logs" || activeTab === "memories"
      ? []
      : items.filter((item) => item.type === activeTab);

  const handleTabChange = (tab: SidebarTab) => {
    setActiveTab(tab);
    if (tab === "heartbeat_logs") {
      setRefreshingLogs(true);
      onRefreshLogs().finally(() => setRefreshingLogs(false));
    } else if (tab === "memories") {
      setRefreshingMemories(true);
      onRefreshMemories().finally(() => setRefreshingMemories(false));
    }
  };

  const handlePatch = async (
    itemId: number,
    patch: Partial<{ status: ItemStatus; needs_search: number }>
  ) => {
    setBusyId(itemId);
    try {
      await onUpdateItem(itemId, patch);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (itemId: number) => {
    setBusyId(itemId);
    try {
      await onDeleteItem(itemId);
    } finally {
      setBusyId(null);
    }
  };

  const content = (
    <aside className="flex h-full w-full flex-col border-l border-[#E8E1D6] bg-[#F6F2EB]/75">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#E8E1D6] px-4 py-3.5">
        <div>
          <h2 className="font-editorial text-base font-semibold text-[#24201C]">
            Muse 记忆脉络
          </h2>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[#8B8379]">
            <Sparkles className="h-3 w-3 text-[#B4533C]" />
            <span>均从对话中自动提炼，无需手动创建</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-lg p-1.5 text-[#6A635B] hover:bg-[#EAE3D7] lg:hidden"
          aria-label="关闭面板"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-5 gap-1 border-b border-[#E8E1D6] bg-[#EFE9DF]/60 p-1.5">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.key;
          const count =
            tab.key === "heartbeat_logs"
              ? null
              : tab.key === "memories"
                ? museMemories.length
                : countActiveByType(tab.key);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleTabChange(tab.key)}
              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                isActive
                  ? "bg-white text-[#24201C] shadow-2xs"
                  : "text-[#6A635B] hover:text-[#24201C]"
              }`}
            >
              <span>{tab.label}</span>
              {count !== null && count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0 text-[10px] ${
                    isActive
                      ? "bg-[#FDF3F0] text-[#B4533C]"
                      : "bg-[#E5DDD0] text-[#6A635B]"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {activeTab === "memories" ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-[#E8E1D6] bg-white px-3.5 py-2.5 text-xs">
              <span className="text-[#6A635B]">
                Muse 私有{" "}
                <strong className="font-semibold text-[#24201C]">
                  {museMemories.length}
                </strong>{" "}
                · 全局{" "}
                <strong className="font-semibold text-[#24201C]">
                  {globalMemories.length}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setRefreshingMemories(true);
                  onRefreshMemories().finally(() =>
                    setRefreshingMemories(false)
                  );
                }}
                className="inline-flex items-center gap-1 text-[#6A635B] hover:text-[#24201C]"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshingMemories ? "animate-spin" : ""}`}
                />
                <span>刷新</span>
              </button>
            </div>

            {/* Section A: Muse-only Memories */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold tracking-wide text-[#B4533C]">
                  Muse 专属记忆（#muse-only）
                </span>
              </div>
              {museMemories.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#DDD4C7] bg-white/60 p-4 text-center text-xs leading-relaxed text-[#8B8379]">
                  暂无专属私有记忆。对话后 Muse 会自动把陪伴细节与临时状态记在这里。
                </div>
              ) : (
                museMemories.map((mem) => {
                  const isBusy = busyMemId === mem.id;
                  return (
                    <div
                      key={mem.id}
                      className="rounded-xl border border-[#E8E1D6] bg-white p-3 shadow-2xs"
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="rounded-full border border-[#F0D5CE] bg-[#FDF3F0] px-2 py-0.5 text-[10px] font-medium text-[#B4533C]">
                          {mem.kind} · #muse-only
                        </span>
                        <span className="text-[10px] text-[#9A9288]">
                          {mem.timestamp.slice(0, 16).replace("T", " ")}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-[#24201C]">
                        {mem.text}
                      </p>
                      <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-[#F4EFE7] pt-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyMemId(mem.id);
                            try {
                              await onPromoteMemory(mem);
                            } finally {
                              setBusyMemId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#3D6B59] transition hover:bg-[#EFF6F3] disabled:opacity-50"
                        >
                          <ArrowUpRight className="h-3 w-3" />
                          <span>同步到全局</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyMemId(mem.id);
                            try {
                              await onForgetMemory(mem.id);
                            } finally {
                              setBusyMemId(null);
                            }
                          }}
                          title="遗忘"
                          className="rounded-md p-1 text-[#9A9288] transition hover:bg-[#FDF3F0] hover:text-[#B4533C] disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Section B: Global Magpie Memories */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold tracking-wide text-[#3D6B59]">
                  全局 Magpie 记忆（跨工具共享）
                </span>
              </div>
              {globalMemories.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#DDD4C7] bg-white/60 p-4 text-center text-xs leading-relaxed text-[#8B8379]">
                  暂未读取到全局记忆（请确认 Magpie 已启动）。
                </div>
              ) : (
                globalMemories.map((mem) => {
                  const isBusy = busyMemId === mem.id;
                  return (
                    <div
                      key={mem.id}
                      className="rounded-xl border border-[#E8E1D6] bg-white/85 p-3 shadow-2xs"
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="rounded-full border border-[#C7DFD4] bg-[#EFF6F3] px-2 py-0.5 text-[10px] font-medium text-[#3D6B59]">
                          {mem.kind} · global
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyMemId(mem.id);
                            try {
                              await onForgetMemory(mem.id);
                            } finally {
                              setBusyMemId(null);
                            }
                          }}
                          title="遗忘"
                          className="rounded-md p-1 text-[#9A9288] transition hover:bg-[#FDF3F0] hover:text-[#B4533C] disabled:opacity-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="text-xs leading-relaxed text-[#24201C]">
                        {mem.text}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : activeTab === "heartbeat_logs" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-[#E8E1D6] bg-white px-3.5 py-2.5 text-xs">
              <span className="text-[#6A635B]">
                今日巡检{" "}
                <strong className="font-semibold text-[#24201C]">
                  {todayCount}
                </strong>{" "}
                / {dailyLimit} 次
              </span>
              <button
                type="button"
                onClick={() => {
                  setRefreshingLogs(true);
                  onRefreshLogs().finally(() => setRefreshingLogs(false));
                }}
                className="inline-flex items-center gap-1 text-[#6A635B] hover:text-[#24201C]"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshingLogs ? "animate-spin" : ""}`}
                />
                <span>刷新</span>
              </button>
            </div>

            {logs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DDD4C7] bg-white/60 p-6 text-center text-xs leading-relaxed text-[#8B8379]">
                还没有巡检记录。点击上方「立即巡检」或等待后台定时巡检触发。
              </div>
            ) : (
              logs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-[#E8E1D6] bg-white p-3.5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        log.triggered_message_id
                          ? "border-[#EAD4A8] bg-[#FEF8EA] text-[#A16207]"
                          : "border-[#E3DDD2] bg-[#F6F2EB] text-[#6A635B]"
                      }`}
                    >
                      {log.triggered_message_id
                        ? "已发送主动消息"
                        : LOG_STATUS_LABELS[log.status] || log.status}
                    </span>
                    <span className="text-[11px] text-[#9A9288]">
                      {formatShortTime(log.created_at)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#3B3530]">
                    {log.summary}
                  </p>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-[#9A9288]">
                    <span>检查条目: {log.checked_count}</span>
                    {log.triggered_message_id && (
                      <span className="text-[#B4533C]">
                        消息 #{log.triggered_message_id}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#DDD4C7] bg-white/60 p-6 text-center text-xs leading-relaxed text-[#8B8379]">
            暂无自动提炼的
            {TABS.find((t) => t.key === activeTab)?.label}。
            <br />
            在左侧对话中聊聊你的计划或兴趣，Muse 会自动为你记录在这里。
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const statusInfo = STATUS_META[item.status] || STATUS_META.active;
              const isBusy = busyId === item.id;
              const isDone = item.status === "done";
              const isPaused = item.status === "paused";

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border border-[#E8E1D6] bg-white p-3.5 shadow-2xs transition ${
                    isDone ? "opacity-65" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3
                      className={`text-sm font-medium leading-snug text-[#24201C] ${
                        isDone ? "line-through" : ""
                      }`}
                    >
                      {item.title}
                    </h3>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusInfo.className}`}
                    >
                      {statusInfo.label}
                    </span>
                  </div>

                  {item.detail && (
                    <p className="mt-1.5 text-xs leading-relaxed text-[#6A635B]">
                      {item.detail}
                    </p>
                  )}

                  {(item.next_check_at || item.last_checked_at) && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9A9288]">
                      {item.next_check_at && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          下次巡检 {formatShortTime(item.next_check_at)}
                        </span>
                      )}
                      {item.last_checked_at && (
                        <span>
                          上次检查 {formatShortTime(item.last_checked_at)}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2EDE4] pt-2.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handlePatch(item.id, {
                          needs_search: item.needs_search ? 0 : 1,
                        })
                      }
                      title="开启后，后台巡检时会尝试联网检索最新动态"
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition disabled:opacity-50 ${
                        item.needs_search
                          ? "border-[#D6C6B2] bg-[#FAF4EB] text-[#8C5A2B]"
                          : "border-[#ECE6DC] bg-[#FAF8F5] text-[#8B8379] hover:text-[#24201C]"
                      }`}
                    >
                      <Globe className="h-3 w-3" />
                      <span>{item.needs_search ? "联网追踪" : "本地跟进"}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      {!isDone ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handlePatch(item.id, { status: "done" })
                          }
                          title="标记已完成"
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#3D6B59] transition hover:bg-[#EFF6F3] disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />
                          <span>完成</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handlePatch(item.id, { status: "active" })
                          }
                          title="恢复进行中"
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#6A635B] transition hover:bg-[#F3EDE3] disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>恢复</span>
                        </button>
                      )}

                      {!isDone && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handlePatch(item.id, {
                              status: isPaused ? "active" : "paused",
                            })
                          }
                          title={isPaused ? "恢复跟进" : "暂停跟进"}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#6A635B] transition hover:bg-[#F3EDE3] disabled:opacity-50"
                        >
                          {isPaused ? (
                            <>
                              <Play className="h-3 w-3" />
                              <span>继续</span>
                            </>
                          ) : (
                            <>
                              <Pause className="h-3 w-3" />
                              <span>暂停</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDelete(item.id)}
                        title="删除"
                        className="rounded-md p-1 text-[#9A9288] transition hover:bg-[#FDF3F0] hover:text-[#B4533C] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <div className="hidden h-full w-[380px] shrink-0 lg:block xl:w-[410px]">
        {content}
      </div>

      {/* Mobile slide-over sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-[#24201C]/25 backdrop-blur-[1px] lg:hidden">
          <div className="h-full w-full max-w-sm bg-[#FAF8F5] shadow-xl">
            {content}
          </div>
        </div>
      )}
    </>
  );
}
