"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  MessageSquareText,
  PanelLeftClose,
  Search,
  X,
} from "lucide-react";
import type { Message } from "@/lib/types";

interface HistorySidebarProps {
  messages: Message[];
  activeMessageId: number | null;
  onJumpToMessage: (id: number) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function formatShortTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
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

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIndex = lowerText.indexOf(lowerQuery, cursor);
  let keyIdx = 0;

  while (matchIndex !== -1) {
    if (matchIndex > cursor) {
      parts.push(text.slice(cursor, matchIndex));
    }
    parts.push(
      <mark
        key={`hl-${keyIdx++}`}
        className="rounded-xs bg-[#F5D6CE] px-0.5 text-[#24201C]"
      >
        {text.slice(matchIndex, matchIndex + q.length)}
      </mark>
    );
    cursor = matchIndex + q.length;
    matchIndex = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export default function HistorySidebar({
  messages,
  activeMessageId,
  onJumpToMessage,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: HistorySidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const desktopListRef = useRef<HTMLDivElement | null>(null);
  const mobileListRef = useRef<HTMLDivElement | null>(null);

  const userMessages = useMemo(() => {
    return messages.filter((m) => m.role === "user");
  }, [messages]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return userMessages;
    return userMessages.filter((m) => m.content.toLowerCase().includes(q));
  }, [userMessages, searchQuery]);

  useEffect(() => {
    if (searchQuery.trim()) return;
    if (!collapsed && desktopListRef.current) {
      desktopListRef.current.scrollTop = desktopListRef.current.scrollHeight;
    }
    if (mobileOpen && mobileListRef.current) {
      mobileListRef.current.scrollTop = mobileListRef.current.scrollHeight;
    }
  }, [userMessages.length, collapsed, mobileOpen, searchQuery]);

  const handleSelect = (id: number) => {
    onJumpToMessage(id);
    if (mobileOpen) {
      onCloseMobile();
    }
  };

  const renderPanelContent = (isMobile: boolean) => (
    <div className="flex h-full flex-col bg-[#F6F2EB]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#E8E1D6] px-4 py-3.5">
        <div className="flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-[#B4533C]" />
          <h2 className="font-editorial text-sm font-semibold text-[#24201C]">
            我的发言记录
          </h2>
          <span className="rounded-full bg-[#EAE2D6] px-2 py-0.5 text-[11px] font-medium text-[#6A635B]">
            {searchQuery.trim()
              ? `${filteredMessages.length}/${userMessages.length}`
              : userMessages.length}
          </span>
        </div>
        <button
          type="button"
          onClick={isMobile ? onCloseMobile : onToggleCollapse}
          className="rounded-lg p-1 text-[#6A635B] transition hover:bg-[#EAE2D6]/60 hover:text-[#24201C]"
          aria-label={isMobile ? "关闭发言记录" : "收起左侧栏"}
          title={isMobile ? "关闭" : "收起侧边栏"}
        >
          {isMobile ? (
            <X className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Search Box */}
      <div className="shrink-0 border-b border-[#E8E1D6] px-3 py-2.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#9A9288]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="检索我的发言..."
            className="w-full rounded-xl border border-[#DFD6C9] bg-white py-1.5 pr-7 pl-8 text-xs text-[#24201C] placeholder:text-[#9A9288] focus:border-[#B4533C]/60 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="清除搜索"
              className="absolute right-2 rounded-full p-0.5 text-[#9A9288] hover:bg-[#F3EDE3] hover:text-[#24201C]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* User Messages List */}
      <div
        ref={isMobile ? mobileListRef : desktopListRef}
        className="flex-1 overflow-y-auto px-2.5 py-2.5"
      >
        {userMessages.length === 0 ? (
          <div className="mt-8 px-3 text-center text-xs leading-relaxed text-[#9A9288]">
            暂无发言记录
            <br />
            发送消息后这里会自动索引
          </div>
        ) : filteredMessages.length === 0 ? (
          <div className="mt-8 px-3 text-center text-xs leading-relaxed text-[#9A9288]">
            未找到包含 “{searchQuery.trim()}” 的发言
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {filteredMessages.map((msg) => {
              const isActive = activeMessageId === msg.id;
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => handleSelect(msg.id)}
                  className={`group w-full rounded-xl border px-3 py-2.5 text-left transition ${
                    isActive
                      ? "border-[#B4533C]/60 bg-white shadow-2xs"
                      : "border-transparent bg-transparent hover:border-[#E8E1D6] hover:bg-white/80"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#9A9288]">
                      {formatShortTime(msg.created_at)}
                    </span>
                    {isActive && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#B4533C]" />
                    )}
                  </div>
                  <p className="line-clamp-2 text-xs leading-relaxed break-words text-[#24201C]">
                    {renderHighlightedText(msg.content, searchQuery)}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Left Sidebar */}
      {!collapsed && (
        <aside className="hidden h-full w-64 shrink-0 border-r border-[#E8E1D6] md:block xl:w-72">
          {renderPanelContent(false)}
        </aside>
      )}

      {/* Mobile Left Drawer */}
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 flex bg-[#24201C]/30 backdrop-blur-[2px] md:hidden"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="h-full w-72 max-w-[85vw] border-r border-[#E8E1D6] shadow-2xl"
          >
            {renderPanelContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}
