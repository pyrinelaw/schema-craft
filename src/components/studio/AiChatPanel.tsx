'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Wrench,
} from 'lucide-react';
import type { ValidationIssue } from '@/lib/patch';
import type { GuardrailValidationStatus } from '@/schemas/generate';
import type { SourceMode } from '@/schemas/page';

export type AiRepairProgress = {
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly issues: readonly ValidationIssue[];
};

export type AiChatMessage =
  | {
      readonly id: string;
      readonly role: 'user';
      readonly text: string;
    }
  | {
      readonly id: string;
      readonly role: 'assistant';
      readonly status: 'streaming' | 'done' | 'stopped' | 'error';
      readonly model?: string;
      readonly componentCount: number;
      readonly pendingType?: string;
      readonly droppedCount?: number;
      readonly ttftMs?: number | null;
      readonly latencyMs?: number;
      readonly validationStatus?: GuardrailValidationStatus;
      readonly repairAttempts?: number;
      readonly repairState?: AiRepairProgress;
      readonly guardrailIssues?: readonly ValidationIssue[];
      readonly errorCode?: string;
      readonly errorMessage?: string;
    };

export type AiChatPanelProps = {
  readonly sourceMode: SourceMode;
  readonly isGenerating: boolean;
  readonly messages: readonly AiChatMessage[];
  readonly onGenerate: (prompt: string) => void;
  readonly onStop: () => void;
};

const QUICK_PROMPTS = [
  '生成一個夏季運動鞋促銷活動頁',
  'Create a minimalist skincare new-arrival page',
  '打造黑五限時閃購與領券會場',
] as const;

function renderAssistantSummary(message: Extract<AiChatMessage, { role: 'assistant' }>): string {
  if (message.status === 'streaming') {
    if (message.repairState) {
      const firstIssue = message.repairState.issues[0];
      const issueHint = firstIssue ? `（${firstIssue.path}: ${firstIssue.message}）` : '';
      return `偵測到 ${message.repairState.issues.length} 項結構異常，正觸發第 ${message.repairState.attempt}/${message.repairState.maxAttempts} 次自動自愈修復${issueHint}`;
    }

    const rendered =
      message.componentCount > 0
        ? `${message.componentCount} block${message.componentCount > 1 ? 's' : ''} rendered`
        : 'Starting stream';
    return message.pendingType
      ? `${rendered} · Streaming ${message.pendingType}...`
      : `${rendered}...`;
  }

  if (message.status === 'stopped') {
    return message.componentCount > 0
      ? `已停止 · 保留 ${message.componentCount} 個合法組件（可一鍵 Undo）`
      : '已停止生成';
  }

  if (message.status === 'error') {
    return message.errorMessage ?? 'Generation failed';
  }

  const timingParts: string[] = [];
  if (message.ttftMs != null) {
    timingParts.push(`TTFT ${message.ttftMs}ms`);
  }
  if (message.latencyMs != null) {
    timingParts.push(`${(message.latencyMs / 1000).toFixed(1)}s`);
  }
  const timingSuffix = timingParts.length > 0 ? ` · ${timingParts.join(' · ')}` : '';
  return `已生成 ${message.componentCount} 個組件${timingSuffix}`;
}

function renderGuardrailBadge(message: Extract<AiChatMessage, { role: 'assistant' }>) {
  if (message.status === 'streaming' && message.repairState) {
    return (
      <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
        <Wrench className="size-2.5 shrink-0" aria-hidden />
        觸發第 {message.repairState.attempt} 次自動自愈修復中
      </span>
    );
  }

  if (message.status === 'done') {
    if (message.validationStatus === 'first_pass') {
      return (
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200">
          <ShieldCheck className="size-2.5 shrink-0" aria-hidden />
          已通過 Zod 協議校驗
        </span>
      );
    }

    if (message.validationStatus === 'repaired') {
      return (
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-indigo-200">
          <Wrench className="size-2.5 shrink-0" aria-hidden />
          觸發 {message.repairAttempts ?? 1} 次自動自愈修復
        </span>
      );
    }

    if (message.validationStatus === 'partial_fallback') {
      return (
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200">
          <ShieldAlert className="size-2.5 shrink-0" aria-hidden />
          觸發 {message.repairAttempts ?? 2} 次自動自愈修復（已安全略過{' '}
          {message.droppedCount ?? 0} 個異常區塊）
        </span>
      );
    }
  }

  if (message.status === 'error' && message.errorCode === 'GUARDRAIL_VALIDATION_FAILED') {
    return (
      <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-800">
        <ShieldAlert className="size-2.5 shrink-0" aria-hidden />
        Zod 防線已攔截異常輸出
      </span>
    );
  }

  return null;
}

/**
 * 左欄 AI Copilot 生成對話面板：
 * - 接收自然語言需求，透過 `onGenerate` 觸發 Streaming 整頁漸進生成
 * - 即時呈現已推送至畫布的區塊數、Zod 校驗與自動自愈修復狀態標籤、TTFT 與 Abort 中止控制
 */
export function AiChatPanel({
  sourceMode,
  isGenerating,
  messages,
  onGenerate,
  onStop,
}: AiChatPanelProps) {
  const [promptInput, setPromptInput] = useState<string>('');
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const isDraftMode = sourceMode === 'draft';
  const trimmedPrompt = promptInput.trim();
  const canSubmit = isDraftMode && !isGenerating && trimmedPrompt.length >= 2;

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages]);

  const submitPrompt = () => {
    if (!canSubmit) return;
    onGenerate(trimmedPrompt);
    setPromptInput('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitPrompt();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitPrompt();
    }
  };

  return (
    <section
      aria-label="AI Page Generator"
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50/80 p-3"
    >
      {/* 初始引導或對話歷史 */}
      {messages.length === 0 ? (
        <div className="flex items-start gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <Bot className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 text-xs leading-relaxed text-zinc-600">
            <p className="font-medium text-zinc-900">Streaming 頁面架構引擎</p>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              輸入活動主題或風格需求，AI 將依 8 個已註冊組件 Schema 逐區塊生成，並由 Zod 防線自動自愈校驗。
            </p>
          </div>
        </div>
      ) : (
        <div ref={chatScrollRef} className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
          {messages.map((message) => {
            if (message.role === 'user') {
              return (
                <div key={message.id} className="flex items-start justify-end gap-1.5">
                  <div className="max-w-[85%] rounded-xl rounded-tr-xs bg-zinc-900 px-2.5 py-1.5 text-[11px] leading-relaxed text-white">
                    {message.text}
                  </div>
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-zinc-600">
                    <User className="size-3" aria-hidden />
                  </span>
                </div>
              );
            }

            const isError = message.status === 'error';
            const isStreaming = message.status === 'streaming';
            const isStopped = message.status === 'stopped';
            const guardrailBadge = renderGuardrailBadge(message);

            return (
              <div key={message.id} className="flex items-start gap-1.5">
                <span
                  className={`flex size-5 shrink-0 items-center justify-center rounded-full ${
                    isError
                      ? 'bg-rose-100 text-rose-700'
                      : isStreaming
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {isStreaming ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden />
                  ) : isError ? (
                    <AlertCircle className="size-3" aria-hidden />
                  ) : (
                    <CheckCircle2 className="size-3" aria-hidden />
                  )}
                </span>

                <div
                  className={`min-w-0 flex-1 rounded-xl rounded-tl-xs border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                    isError
                      ? 'border-rose-200 bg-rose-50 text-rose-800'
                      : isStopped
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-zinc-200 bg-white text-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-zinc-900">
                      {isError
                        ? message.errorCode === 'AI_CONFIG_MISSING'
                          ? 'API Key Required'
                          : 'Generation Failed'
                        : 'SchemaCraft Copilot'}
                    </span>
                    {message.model ? (
                      <span className="truncate rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[9px] text-zinc-500">
                        {message.model}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 break-words">{renderAssistantSummary(message)}</p>
                  {guardrailBadge}
                  {message.guardrailIssues && message.guardrailIssues.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5 rounded-md bg-zinc-900/5 px-2 py-1 font-mono text-[10px]">
                      {message.guardrailIssues.slice(0, 3).map((issue, idx) => (
                        <li key={`${issue.path}-${idx}`} className="truncate">
                          {issue.path}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 快捷範例提示 */}
      <div className="space-y-1">
        <span className="block text-[10px] font-medium text-zinc-400">Try a prompt</span>
        <div className="flex flex-wrap gap-1">
          {QUICK_PROMPTS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={!isDraftMode || isGenerating}
              onClick={() => setPromptInput(preset)}
              className="max-w-full truncate rounded-md border border-zinc-200 bg-white px-2 py-1 text-left text-[10px] text-zinc-600 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {/* 輸入框與發送 / 中止控制 */}
      <form onSubmit={handleSubmit} className="space-y-2">
        <textarea
          aria-label="AI page generation prompt"
          rows={2}
          value={promptInput}
          disabled={!isDraftMode || isGenerating}
          onChange={(event) => setPromptInput(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            isDraftMode
              ? 'Describe the storefront page to stream...'
              : 'Switch to Draft mode to generate...'
          }
          className="w-full resize-none rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-zinc-100"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[10px] text-zinc-400">
            {isGenerating ? 'Streaming into canvas...' : 'Enter to generate · Single-step Undo'}
          </span>

          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-rose-700"
            >
              <Square className="size-3 fill-current" aria-hidden />
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Sparkles className="size-3" aria-hidden />
              <span>Generate</span>
              <Send className="size-2.5" aria-hidden />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
