"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUp,
  FileText,
  ImagePlus,
  Loader2,
  PanelLeftOpen,
  PanelRightOpen,
  Paperclip,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { ActiveStream, Attachment, Message } from "@/lib/types";
import { API_BASE, uploadFile } from "@/lib/api";
import Markdown from "@/components/Markdown";

interface ChatPaneProps {
  companionName: string;
  magpieUrl: string;
  modelsCount: number;
  gatewayOnline: boolean;
  messages: Message[];
  screenClearedAt: string;
  activeStreams: ActiveStream[];
  isInitialLoading?: boolean;
  isRunningHeartbeat: boolean;
  highlightedMessageId: number | null;
  leftSidebarCollapsed: boolean;
  onSendMessage: (text: string, attachments?: Attachment[]) => void;
  onInterrupt: (runId?: string) => void;
  onClearMessages: () => Promise<void>;
  onRunHeartbeat: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenMobileSidebar: () => void;
  onToggleLeftSidebar: () => void;
  onOpenMobileLeftSidebar: () => void;
  onShowToast: (text: string, type?: "info" | "error") => void;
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

function formatSize(bytes: number): string {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PLACEHOLDER_ATTACHMENT_TEXT = "（发送了附件）";

export default function ChatPane({
  companionName,
  magpieUrl,
  modelsCount,
  gatewayOnline,
  messages,
  screenClearedAt,
  activeStreams,
  isInitialLoading = false,
  isRunningHeartbeat,
  highlightedMessageId,
  leftSidebarCollapsed,
  onSendMessage,
  onInterrupt,
  onClearMessages,
  onRunHeartbeat,
  onOpenSettings,
  onOpenMobileSidebar,
  onToggleLeftSidebar,
  onOpenMobileLeftSidebar,
  onShowToast,
}: ChatPaneProps) {
  const [input, setInput] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [showOlder, setShowOlder] = useState(false);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasInitialScrolledRef = useRef(false);

  const { olderMessages, visibleMessages } = useMemo(() => {
    const clearedMs = screenClearedAt ? Date.parse(screenClearedAt) : NaN;
    if (Number.isNaN(clearedMs)) {
      return { olderMessages: [] as Message[], visibleMessages: messages };
    }
    const older: Message[] = [];
    const visible: Message[] = [];
    for (const msg of messages) {
      const t = Date.parse(msg.created_at);
      if (!Number.isNaN(t) && t < clearedMs) {
        older.push(msg);
      } else {
        visible.push(msg);
      }
    }
    return { olderMessages: older, visibleMessages: visible };
  }, [messages, screenClearedAt]);
  // 只有用户停在底部时才跟随新消息；向上翻看历史时不再强制滚到底部。
  const stickToBottomRef = useRef(true);
  const prevMessagesRef = useRef<{ count: number; lastId: number | null }>({
    count: 0,
    lastId: null,
  });

  const isNearBottom = () => {
    const el = messagesScrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 96;
  };

  const handleMessagesScroll = () => {
    stickToBottomRef.current = isNearBottom();
  };

  const isStreaming = activeStreams.length > 0;
  const streamingSignature = activeStreams
    .map((s) => `${s.run_id}:${s.content.length}`)
    .join("|");

  useEffect(() => {
    const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
    const lastId = lastMsg?.id ?? null;
    const prev = prevMessagesRef.current;
    prevMessagesRef.current = { count: messages.length, lastId };

    if (!hasInitialScrolledRef.current) {
      if (messages.length > 0 || isStreaming) {
        messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
        hasInitialScrolledRef.current = true;
        stickToBottomRef.current = true;
      }
      return;
    }

    // 自己刚发出新消息时，无论之前翻到哪里都回到最新一条。
    const appendedUserMessage =
      messages.length > prev.count &&
      lastId !== prev.lastId &&
      lastMsg?.role === "user";
    if (appendedUserMessage) {
      stickToBottomRef.current = true;
    }
    if (!stickToBottomRef.current) return;

    messagesEndRef.current?.scrollIntoView({
      behavior: isStreaming ? "auto" : "smooth",
    });
  }, [messages, isStreaming, streamingSignature]);

  // 清屏相当于开一轮新对话：回到空白的底部。
  useEffect(() => {
    stickToBottomRef.current = true;
    messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [screenClearedAt]);

  // 从左侧发言记录跳到已清屏的旧消息时，先展开旧对话再定位。
  useEffect(() => {
    if (highlightedMessageId == null) return;
    if (!olderMessages.some((m) => m.id === highlightedMessageId)) return;
    setShowOlder(true);
    const timer = setTimeout(() => {
      document
        .getElementById(`msg-${highlightedMessageId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    return () => clearTimeout(timer);
  }, [highlightedMessageId, olderMessages]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setIsUploading(true);
    try {
      for (const file of files.slice(0, 5)) {
        try {
          const attachment = await uploadFile(file);
          setPendingAttachments((prev) => [...prev, attachment]);
        } catch (err) {
          onShowToast(
            err instanceof Error ? err.message : `上传 ${file.name} 失败`,
            "error"
          );
        }
      }
    } finally {
      setIsUploading(false);
    }
  };

  const handlePickFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    void uploadFiles(files);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files || []);
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length === 0) return;
    e.preventDefault();
    void uploadFiles(images);
  };

  const removeAttachment = (index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if ((!trimmed && pendingAttachments.length === 0) || isUploading)
      return;
    const attachments = pendingAttachments;
    setInput("");
    setPendingAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSendMessage(trimmed || PLACEHOLDER_ATTACHMENT_TEXT, attachments);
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

  const renderAttachments = (attachments?: Attachment[]) => {
    if (!attachments || attachments.length === 0) return null;
    return (
      <div className="mt-2 flex flex-col gap-2">
        {attachments.map((att, idx) => {
          const href = `${API_BASE}${att.url}`;
          if ((att.mime || "").startsWith("image/")) {
            return (
              <a
                key={`${att.url}-${idx}`}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={href}
                  alt={att.name}
                  className="max-h-64 rounded-xl border border-[#E8E1D6] object-contain"
                />
              </a>
            );
          }
          return (
            <a
              key={`${att.url}-${idx}`}
              href={href}
              download={att.name}
              target="_blank"
              rel="noreferrer noopener"
              className="flex items-center gap-2 rounded-lg border border-[#E8E1D6] bg-[#FAF8F5] px-2.5 py-1.5 text-xs text-[#4A443E] transition hover:bg-[#F3EDE3]"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-[#B4533C]" />
              <span className="max-w-[200px] truncate">{att.name}</span>
              <span className="text-[11px] text-[#9A9288]">
                {formatSize(att.size)}
              </span>
            </a>
          );
        })}
      </div>
    );
  };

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
            disabled={isClearing || visibleMessages.length === 0}
            title="只清空当前聊天区，左侧发言记录仍会保留"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
              confirmClear
                ? "border-[#D9826C] bg-[#FDF3F0] text-[#B4533C]"
                : "border-[#E8E1D6] bg-white text-[#6A635B] hover:border-[#D6CCBD] hover:text-[#24201C]"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{confirmClear ? "确认清屏？" : "清屏"}</span>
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
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {olderMessages.length > 0 && (
            <div className="flex items-center justify-center">
              <button
                type="button"
                onClick={() => setShowOlder((prev) => !prev)}
                className="rounded-full border border-[#E8E1D6] bg-white/80 px-3 py-1 text-[11px] text-[#6A635B] transition hover:border-[#D6CCBD] hover:text-[#24201C]"
              >
                {showOlder
                  ? `收起之前的 ${olderMessages.length} 条对话`
                  : `已清屏 · 展开之前的 ${olderMessages.length} 条对话`}
              </button>
            </div>
          )}

          {isInitialLoading && messages.length === 0 && !isStreaming ? (
            <div className="my-12 flex items-center justify-center text-xs text-[#9A9288]">
              正在加载对话...
            </div>
          ) : visibleMessages.length === 0 && olderMessages.length === 0 && !isStreaming ? (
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
            (showOlder ? [...olderMessages, ...visibleMessages] : visibleMessages).map((msg) => {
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
                    <div className="flex max-w-[82%] flex-col items-end gap-1.5 sm:max-w-[75%]">
                      <div
                        title={timeStr || undefined}
                        className={`rounded-2xl rounded-br-sm bg-[#292420] px-3.5 py-2 text-sm leading-relaxed text-[#FAF8F5] shadow-xs transition-shadow duration-300 ${
                          isHighlighted
                            ? "ring-2 ring-[#B4533C]/70 ring-offset-2 ring-offset-[#FAF8F5]"
                            : ""
                        }`}
                      >
                        <div className="whitespace-pre-wrap break-words">
                          {msg.content}
                        </div>
                      </div>
                      {renderAttachments(msg.attachments)}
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
                    <div className="break-words text-[#24201C]">
                      <Markdown content={msg.content} />
                    </div>
                    {renderAttachments(msg.attachments)}
                  </div>
                </div>
              );
            })
          )}

          {visibleMessages.length === 0 &&
            olderMessages.length > 0 &&
            !isStreaming && (
              <div className="my-8 text-center text-xs text-[#9A9288]">
                已清屏，开始新的一轮对话。
              </div>
            )}

          {activeStreams.map((stream) => (
            <div key={stream.run_id} className="flex justify-start">
              <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-[#E8E1D6] bg-white px-4.5 py-3.5 text-sm leading-relaxed text-[#24201C] shadow-2xs sm:max-w-[80%]">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-xs font-medium text-[#6A635B]">
                    {companionName || "Muse"}
                  </span>
                  <span className="text-[11px] text-[#B4533C]">正在回复…</span>
                  <button
                    type="button"
                    onClick={() => onInterrupt(stream.run_id)}
                    title="停止生成此条回复"
                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-[#E8E1D6] bg-[#FAF8F5] px-2 py-0.5 text-[11px] font-medium text-[#6A635B] transition hover:border-[#D9826C] hover:bg-[#FDF3F0] hover:text-[#B4533C]"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>停止</span>
                  </button>
                </div>
                <div className="break-words">
                  <Markdown content={stream.content} />
                  <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-[#B4533C]/70 align-middle" />
                </div>
              </div>
            </div>
          ))}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-[#E8E1D6] bg-[#FAF8F5] px-4 py-3.5 sm:px-8">
        <div className="mx-auto max-w-3xl">
          {(pendingAttachments.length > 0 || isUploading) && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {pendingAttachments.map((att, idx) => (
                <div
                  key={`${att.url}-${idx}`}
                  className="flex items-center gap-2 rounded-lg border border-[#E8E1D6] bg-[#FAF8F5] px-2 py-1"
                >
                  {att.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`${API_BASE}${att.url}`}
                      alt={att.name}
                      className="h-8 w-8 rounded object-cover"
                    />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-[#6A635B]" />
                  )}
                  <span className="max-w-[160px] truncate text-xs text-[#4A443E]">
                    {att.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(idx)}
                    aria-label="移除附件"
                    title="移除附件"
                    className="text-[#9A9288] transition hover:text-[#B4533C]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {isUploading && (
                <span className="flex items-center gap-1 text-xs text-[#6A635B]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  上传中…
                </span>
              )}
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={handlePickFiles}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={handlePickFiles}
          />

          <div className="flex items-end gap-1.5 rounded-2xl border border-[#DFD6C9] bg-white p-2.5 shadow-xs focus-within:border-[#B4533C]/60 focus-within:ring-2 focus-within:ring-[#B4533C]/10">
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              disabled={isUploading}
              title="插入图片（也支持直接粘贴截图）"
              aria-label="插入图片"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6A635B] transition hover:bg-[#F7F3EC] disabled:opacity-50"
            >
              <ImagePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              title="上传文件"
              aria-label="上传文件"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6A635B] transition hover:bg-[#F7F3EC] disabled:opacity-50"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                isStreaming
                  ? `${companionName || "Muse"} 正在回复中，你可以继续发送消息或点右侧停止…`
                  : "说说最近在忙什么、有什么新兴趣或想跟进的事…（Enter 发送，Shift+Enter 换行）"
              }
              className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed text-[#24201C] placeholder:text-[#9A9288] focus:outline-none"
            />
            {isStreaming && (
              <button
                type="button"
                onClick={() => onInterrupt()}
                title="打断当前正在生成的回复"
                aria-label="停止生成"
                className="flex h-9 shrink-0 items-center gap-1 rounded-xl border border-[#E9B8AE] bg-[#FDF3F0] px-2.5 text-xs font-medium text-[#B4533C] transition hover:bg-[#FADFD8]"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>停止</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isUploading || (!input.trim() && pendingAttachments.length === 0)}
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
