"use client";

import React, { useEffect, useState } from "react";
import { Bell, CheckCircle2, Eye, EyeOff, RefreshCw, X } from "lucide-react";
import type { MuseSettings } from "@/lib/types";

interface SettingsDrawerProps {
  open: boolean;
  settings: MuseSettings;
  resolvedMagpieUrl: string;
  models: string[];
  onClose: () => void;
  onSave: (patch: Partial<MuseSettings>) => Promise<void>;
  onRefreshModels: () => Promise<string[]>;
  onTestNotification: () => Promise<boolean>;
}

export default function SettingsDrawer({
  open,
  settings,
  resolvedMagpieUrl,
  models,
  onClose,
  onSave,
  onRefreshModels,
  onTestNotification,
}: SettingsDrawerProps) {
  const [form, setForm] = useState<MuseSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const [isTestingNotify, setIsTestingNotify] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setForm(settings);
      setFeedback(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const setField = (key: keyof MuseSettings, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleRefreshModels = async () => {
    setIsRefreshingModels(true);
    setFeedback(null);
    try {
      const list = await onRefreshModels();
      setFeedback({
        type: "success",
        text:
          list.length > 0
            ? `已获取 ${list.length} 个可用模型`
            : "已连接网关，但暂未返回可用模型",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "刷新模型失败",
      });
    } finally {
      setIsRefreshingModels(false);
    }
  };

  const handleTestNotify = async () => {
    setIsTestingNotify(true);
    setFeedback(null);
    try {
      const ok = await onTestNotification();
      setFeedback({
        type: ok ? "success" : "error",
        text: ok
          ? "测试通知已发出，请留意 macOS 右上角通知"
          : "通知发送失败，请检查系统通知权限",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "发送测试通知失败",
      });
    } finally {
      setIsTestingNotify(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      await onSave(form);
      setFeedback({ type: "success", text: "设置已保存并立即生效" });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "保存设置失败",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const hasModels = models.length > 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-[#24201C]/30 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-lg flex-col border-l border-[#E8E1D6] bg-[#FAF8F5] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8E1D6] bg-white px-6 py-4">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-[#24201C]">
              伙伴与系统设置
            </h2>
            <p className="mt-0.5 text-xs text-[#8B8379]">
              配置人设、Magpie 双模型网关及后台巡检规则
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6A635B] transition hover:bg-[#F3EDE3] hover:text-[#24201C]"
            aria-label="关闭设置"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-6 overflow-y-auto px-6 py-5"
        >
          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                feedback.type === "success"
                  ? "border-[#C7DFD4] bg-[#EFF6F3] text-[#3D6B59]"
                  : "border-[#E9B8AE] bg-[#FDF3F0] text-[#B4533C]"
              }`}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Section 1: Companion Persona */}
          <section className="space-y-3 rounded-2xl border border-[#E8E1D6] bg-white p-4">
            <h3 className="text-xs font-semibold tracking-wide text-[#6A635B] uppercase">
              伙伴人设
            </h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#24201C]">
                伙伴名称
              </label>
              <input
                type="text"
                value={form.companion_name || ""}
                onChange={(e) => setField("companion_name", e.target.value)}
                placeholder="Muse"
                className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#24201C]">
                人设提示词（Persona Prompt）
              </label>
              <textarea
                rows={4}
                value={form.persona_prompt || ""}
                onChange={(e) => setField("persona_prompt", e.target.value)}
                placeholder="描述你希望伙伴保持的语气、风格与陪伴方式..."
                className="w-full resize-y rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-xs leading-relaxed text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
              />
            </div>
          </section>

          {/* Section 2: Magpie Gateway & Models */}
          <section className="space-y-3 rounded-2xl border border-[#E8E1D6] bg-white p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wide text-[#6A635B] uppercase">
                Magpie 网关与双模型
              </h3>
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={isRefreshingModels}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D6] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#24201C] transition hover:bg-[#F1EAE0] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3 w-3 ${
                    isRefreshingModels ? "animate-spin" : ""
                  }`}
                />
                <span>刷新模型</span>
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#24201C]">
                Magpie Base URL（留空则自动探测）
              </label>
              <input
                type="text"
                value={form.magpie_base_url || ""}
                onChange={(e) => setField("magpie_base_url", e.target.value)}
                placeholder={resolvedMagpieUrl || "http://127.0.0.1:3425/v1"}
                className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
              />
              {resolvedMagpieUrl && (
                <p className="mt-1 text-[11px] text-[#8B8379]">
                  当前解析地址：{resolvedMagpieUrl}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#24201C]">
                Magpie API Key（本地网关通常可留空）
              </label>
              <div className="relative">
                <input
                  type={showKey ? "text" : "password"}
                  value={form.magpie_api_key || ""}
                  onChange={(e) => setField("magpie_api_key", e.target.value)}
                  placeholder="sk-..."
                  className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] py-2 pr-9 pl-3 text-sm text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#8B8379] hover:text-[#24201C]"
                  aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#24201C]">
                  主对话模型（Chat）
                </label>
                {hasModels ? (
                  <select
                    value={form.chat_model || ""}
                    onChange={(e) => setField("chat_model", e.target.value)}
                    className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                  >
                    <option value="">自动选择首个可用模型</option>
                    {form.chat_model && !models.includes(form.chat_model) && (
                      <option value={form.chat_model}>{form.chat_model}</option>
                    )}
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={form.chat_model || ""}
                    onChange={(e) => setField("chat_model", e.target.value)}
                    placeholder="留空自动选择或手动填写模型 ID"
                    className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                  />
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#24201C]">
                  轻量分析模型（提炼与巡检）
                </label>
                {hasModels ? (
                  <select
                    value={form.light_model || ""}
                    onChange={(e) => setField("light_model", e.target.value)}
                    className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                  >
                    <option value="">回退使用主对话模型</option>
                    {form.light_model && !models.includes(form.light_model) && (
                      <option value={form.light_model}>
                        {form.light_model}
                      </option>
                    )}
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={form.light_model || ""}
                    onChange={(e) => setField("light_model", e.target.value)}
                    placeholder="留空则回退主对话模型"
                    className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                  />
                )}
              </div>
            </div>
          </section>

          {/* Section 3: Heartbeat */}
          <section className="space-y-3 rounded-2xl border border-[#E8E1D6] bg-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-[#6A635B] uppercase">
                  后台定时巡检（Heartbeat）
                </h3>
                <p className="mt-0.5 text-[11px] text-[#8B8379]">
                  定时检查你的目标与跟进点，仅在有价值时主动发消息
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.heartbeat_enabled === "true"}
                onClick={() =>
                  setField(
                    "heartbeat_enabled",
                    form.heartbeat_enabled === "true" ? "false" : "true"
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  form.heartbeat_enabled === "true"
                    ? "bg-[#3D6B59]"
                    : "bg-[#D6CEC2]"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                    form.heartbeat_enabled === "true"
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#24201C]">
                  巡检间隔（分钟）
                </label>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={form.heartbeat_interval_minutes || "120"}
                  onChange={(e) =>
                    setField("heartbeat_interval_minutes", e.target.value)
                  }
                  className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#24201C]">
                  每日巡检上限（次）
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.heartbeat_daily_limit || "10"}
                  onChange={(e) =>
                    setField("heartbeat_daily_limit", e.target.value)
                  }
                  className="w-full rounded-xl border border-[#DFD6C9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#24201C] focus:border-[#B4533C] focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Section 4: Notifications & Magpie Memory */}
          <section className="space-y-4 rounded-2xl border border-[#E8E1D6] bg-white p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-medium text-[#24201C]">
                  macOS 桌面通知
                </h3>
                <p className="mt-0.5 text-[11px] text-[#8B8379]">
                  发送主动跟进消息时同步弹出系统提醒
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestNotify}
                  disabled={isTestingNotify}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D6] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#24201C] transition hover:bg-[#F1EAE0] disabled:opacity-60"
                >
                  <Bell className="h-3 w-3 text-[#B4533C]" />
                  <span>{isTestingNotify ? "发送中..." : "测试通知"}</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.notifications_enabled === "true"}
                  onClick={() =>
                    setField(
                      "notifications_enabled",
                      form.notifications_enabled === "true" ? "false" : "true"
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    form.notifications_enabled === "true"
                      ? "bg-[#3D6B59]"
                      : "bg-[#D6CEC2]"
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                      form.notifications_enabled === "true"
                        ? "translate-x-5"
                        : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#F2EDE4] pt-3.5">
              <div>
                <h3 className="text-xs font-medium text-[#24201C]">
                  Magpie Memory 长期记忆同步
                </h3>
                <p className="mt-0.5 text-[11px] text-[#8B8379]">
                  对话时检索长期记忆，并在对话后沉淀重要事实与偏好
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.magpie_memory_enabled === "true"}
                onClick={() =>
                  setField(
                    "magpie_memory_enabled",
                    form.magpie_memory_enabled === "true" ? "false" : "true"
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  form.magpie_memory_enabled === "true"
                    ? "bg-[#3D6B59]"
                    : "bg-[#D6CEC2]"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                    form.magpie_memory_enabled === "true"
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#F2EDE4] pt-3.5">
              <div>
                <h3 className="text-xs font-medium text-[#24201C]">
                  Magpie MCP 工具调用
                </h3>
                <p className="mt-0.5 text-[11px] text-[#8B8379]">
                  允许 Muse 主动调用 Magpie 提供的记忆、历史会话与联网搜索等 MCP 工具
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.magpie_mcp_enabled === "true"}
                onClick={() =>
                  setField(
                    "magpie_mcp_enabled",
                    form.magpie_mcp_enabled === "true" ? "false" : "true"
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  form.magpie_mcp_enabled === "true"
                    ? "bg-[#3D6B59]"
                    : "bg-[#D6CEC2]"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                    form.magpie_mcp_enabled === "true"
                      ? "translate-x-5"
                      : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Footer Save */}
          <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-[#E8E1D6] bg-[#FAF8F5]/95 pt-3 pb-1 backdrop-blur-xs">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#DFD6C9] bg-white px-4 py-2 text-xs font-medium text-[#6A635B] hover:bg-[#F3EDE3]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-xl bg-[#B4533C] px-5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-[#9E4530] disabled:opacity-60"
            >
              {isSaving ? "保存中..." : "保存设置"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
