"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUp,
  PanelLeftOpen,
  PanelRightOpen,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Message } from "@/lib/types";

interface ChatPaneProps {
  companionName: string;
  magpieUrl: string;
  modelsCount: number;
  gatewayOnline: boolean;
  messages: Message[];
  streamingContent: string | null;
  isStreaming: boolean;
  isInitialLoading?: boolean;
  isRunningHeartbeat: boolean;
  highlightedMessageId: number | null;
  leftSidebarCollapsed: boolean;
  onSendMessage: (text: string) => void;
  onClearMessages: () => Promise<void>;
  onRunHeartbeat: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenMobileSidebar: () => void;
  onToggleLeftSidebar: () => void;
  onOpenMobileLeftSidebar: () => void;
}

const STARTER_PROMPTS = [
  "最近我在研究本地 AI 工作流，想每周固定抽出两小时做实验。",
  "帮我盯一下 React 19 和 Next.js 最近的生态动态。",
  "这周五之前我想把读书笔记整理完，到时候记得提醒我。",
];

function formatTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function ChatPane({
  companionName,
  magpieUrl,
  modelsCount,
  gatewayOnline,
  messages,
  streamingContent,
  isStreaming,
  isInitialLoading = false,
  isRunningHeartbeat,
  highlightedMessageId,
  leftSidebarCollapsed,
  onSendMessage,
  onClearMessages,
  onRunHeartbeat,
  onOpenSettings,
  onOpenMobileSidebar,
  onToggleLeftSidebar,
  onOpenMobileLeftSidebar,
}: ChatPaneProps) {
  const [input, setInput] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasInitialScrolledRef = useRef(false);

  useEffect(() => {
    if (!hasInitialScrolledRef.current) {
      if (messages.length > 0 || streamingContent !== null) {
        messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
        hasInitialScrolledRef.current = true;
      }
      return;
    }
    messagesEndRef.current?.scrollIntoView({
      behavior: streamingContent !== null ? "auto" : "smooth",
    });
  }, [messages, streamingContent]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSendMessage(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const handleClearClick = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setIsClearing(true);
    try {
      await onClearMessages();
      setConfirmClear(false);
    } finally {
      setIsClearing(false);
    }
  };

  const compactUrl = magpieUrl
    ? magpieUrl.replace(/^https?:\/\//, "").replace(/\/v1$/, "")
    : "未配置";

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[#FAF8F5]">
      {/* Top Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E8E1D6] bg-[#FAF8F5]/90 px-4 py-3.5 backdrop-blur-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileLeftSidebar}
            className="inline-flex items-center justify-center rounded-lg border border-[#E8E1D6] bg-white p-1.5 text-[#6A635B] hover:bg-[#F7F3EC] md:hidden"
            aria-label="打开我的发言记录"
            title="我的发言记录"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
          {leftSidebarCollapsed && (
            <button
              type="button"
              onClick={onToggleLeftSidebar}
              className="hidden items-center justify-center rounded-lg border border-[#E8E1D6] bg-white p-1.5 text-[#6A635B] hover:bg-[#F7F3EC] md:inline-flex"
              aria-label="展开我的发言记录"
              title="展开左侧栏"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E8E1D6] bg-white text-[#B4533C] shadow-xs">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="font-editorial truncate text-lg font-semibold tracking-tight text-[#24201C]">
                {companionName || "Muse"}
              </h1>
              <span
                title={magpieUrl || "Magpie Gateway"}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  gatewayOnline
                    ? "border-[#C7DFD4] bg-[#EFF6F3] text-[#3D6B59]"
                    : "border-[#E8DFD1] bg-[#F4EFE7] text-[#6A635B]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    gatewayOnline ? "bg-[#3D6B59]" : "bg-[#9A9288]"
                  }`}
                />
                <span className="max-w-[140px] truncate sm:max-w-[200px]">
                  {compactUrl}
                </span>
                <span className="text-[11px] opacity-80">
                  {gatewayOnline
                    ? modelsCount > 0
                      ? `· ${modelsCount} 模型`
                      : "· 在线"
                    : "· 离线"}
                </span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRunHeartbeat}
            disabled={isRunningHeartbeat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E1D6] bg-white px-3 py-1.5 text-xs font-medium text-[#24201C] shadow-2xs transition hover:border-[#D6CCBD] hover:bg-[#F7F3EC] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Activity
              className={`h-3.5 w-3.5 text-[#B4533C] ${
                isRunningHeartbeat ? "animate-pulse" : ""
              }`}
            />
            <span>{isRunningHeartbeat ? "巡检中..." : "立即巡检"}</span>
          </button>

          <button
            type="button"
            onClick={handleClearClick}
            disabled={isClearing || messages.length === 0}
            title="将当前对话归档保留在数据库，并开启新对话"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
              confirmClear
                ? "border-[#D9826C] bg-[#FDF3F0] text-[#B4533C]"
                : "border-[#E8E1D6] bg-white text-[#6A635B] hover:border-[#D6CCBD] hover:text-[#24201C]"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{confirmClear ? "确认归档？" : "新开对话"}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E1D6] bg-white px-3 py-1.5 text-xs font-medium text-[#24201C] shadow-2xs transition hover:border-[#D6CCBD] hover:bg-[#F7F3EC]"
          >
            <Settings className="h-3.5 w-3.5 text-[#6A635B]" />
            <span>设置</span>
          </button>

          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D6] bg-white p-1.5 text-[#6A635B] hover:bg-[#F7F3EC] lg:hidden"
            aria-label="打开记忆面板"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Conversation Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {isInitialLoading && messages.length === 0 && streamingContent === null ? (
            <div className="my-12 flex items-center justify-center text-xs text-[#9A9288]">
              正在加载对话...
            </div>
          ) : messages.length === 0 && streamingContent === null ? (
            <div className="my-8 rounded-2xl border border-[#E8E1D6] bg-white p-6 shadow-2xs sm:p-8">
              <p className="text-xs font-medium tracking-wider text-[#B4533C] uppercase">
                Local Muse
              </p>
              <h2 className="font-editorial mt-2 text-2xl font-semibold text-[#24201C]">
                你好，我是 {companionName || "Muse"}
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6A635B]">
                你可以像对老朋友一样随时和我聊聊最近的想法、想学的新东西，或者正在推进的小目标。对话结束后，我会自动把值得留意的兴趣、目标和跟进点整理到右侧，并在合适的时候主动提醒你。
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSendMessage(prompt)}
                    disabled={isStreaming}
                    className="rounded-xl border border-[#E8E1D6] bg-[#FAF8F5] px-3.5 py-2 text-left text-xs leading-relaxed text-[#4A443E] transition hover:border-[#D2C6B5] hover:bg-[#F3EDE3]"
                  >
                    “{prompt}”
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const isProactive = msg.kind === "proactive";
              const isHighlighted = highlightedMessageId === msg.id;

              if (isUser) {
                const timeStr = formatTime(msg.created_at);
                return (
                  <div
                    key={msg.id}
                    id={`msg-${msg.id}`}
                    className="group flex items-end justify-end gap-2"
                  >
                    {timeStr && (
                      <span className="pointer-events-none select-none pb-1 text-[11px] text-[#9A9288] opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        {timeStr}
                      </span>
                    )}
                    <div
                      title={timeStr || undefined}
                      className={`max-w-[82%] rounded-2xl rounded-br-sm bg-[#292420] px-3.5 py-2 text-sm leading-relaxed text-[#FAF8F5] shadow-xs transition-shadow duration-300 sm:max-w-[75%] ${
                        isHighlighted
                          ? "ring-2 ring-[#B4533C]/70 ring-offset-2 ring-offset-[#FAF8F5]"
                          : ""
                      }`}
                    >
                      <div className="whitespace-pre-wrap break-words">
                        {msg.content}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  id={`msg-${msg.id}`}
                  className="flex justify-start"
                >
                  <div
                    className={`max-w-[88%] rounded-2xl rounded-bl-sm border px-4.5 py-3.5 text-sm leading-relaxed text-[#24201C] shadow-2xs transition-shadow duration-300 sm:max-w-[80%] ${
                      isProactive
                        ? "border-[#E9D7B8] bg-[#FFFDF8]"
                        : "border-[#E8E1D6] bg-white"
                    } ${
                      isHighlighted
                        ? "ring-2 ring-[#B4533C]/70 ring-offset-2 ring-offset-[#FAF8F5]"
                        : ""
                    }`}
                  >
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="text-xs font-medium text-[#6A635B]">
                        {companionName || "Muse"}
                      </span>
                      {isProactive && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#EAD4A8] bg-[#FEF8EA] px-2 py-0.5 text-[11px] font-medium text-[#A16207]">
                          <Sparkles className="h-2.5 w-2.5" />
                          主动跟进
                        </span>
                      )}
                      {msg.created_at && (
                        <span className="ml-auto text-[11px] text-[#9A9288]">
                          {formatTime(msg.created_at)}
                        </span>
                      )}
                    </div>
                    <div className="whitespace-pre-wrap break-words text-[#24201C]">
                      {msg.content}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {streamingContent !== null && (
            <div className="flex justify-start">
              <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-[#E8E1D6] bg-white px-4.5 py-3.5 text-sm leading-relaxed text-[#24201C] shadow-2xs sm:max-w-[80%]">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-xs font-medium text-[#6A635B]">
                    {companionName || "Muse"}
                  </span>
                  <span className="text-[11px] text-[#B4533C]">正在回复…</span>
                </div>
                <div className="whitespace-pre-wrap break-words">
                  {streamingContent}
                  <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-[#B4533C]/70 align-middle" />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-[#E8E1D6] bg-[#FAF8F5] px-4 py-3.5 sm:px-8">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-end gap-2.5 rounded-2xl border border-[#DFD6C9] bg-white p-2.5 shadow-xs focus-within:border-[#B4533C]/60 focus-within:ring-2 focus-within:ring-[#B4533C]/10">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              disabled={isStreaming}
              placeholder={
                isStreaming
                  ? `${companionName || "Muse"} 正在思考...`
                  : "说说最近在忙什么、有什么新兴趣或想跟进的事…（Enter 发送，Shift+Enter 换行）"
              }
              className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed text-[#24201C] placeholder:text-[#9A9288] focus:outline-none disabled:opacity-60"
            />
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isStreaming || !input.trim()}
              aria-label="发送消息"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#B4533C] text-white transition hover:bg-[#9E4530] disabled:cursor-not-allowed disabled:bg-[#DDD5C9] disabled:text-[#9A9288]"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
