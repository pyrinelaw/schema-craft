import type { ValidationIssue } from '@/lib/patch';
import { ApiErrorResponseSchema } from '@/schemas/api';
import {
  GenerateStreamEventSchema,
  type GeneratePageRequest,
  type GenerateStreamEvent,
} from '@/schemas/generate';

/**
 * ─────────────────────────────────────────────────────────────
 * AI Page Generation Streaming Client
 * ─────────────────────────────────────────────────────────────
 * 封裝對 `POST /api/generate` 的 NDJSON 串流請求與逐行 Zod 校驗：
 * - 支援外部 `AbortSignal` 主動停止生成與預設 65 秒整體超時保護
 * - 逐行切分流式封包，所有增量區塊必須經 `GenerateStreamEventSchema.safeParse()` 方可推送至 UI
 */

const DEFAULT_STREAM_TIMEOUT_MS = 95_000;

export type GenerateStreamCallbacks = {
  readonly onStart?: (event: Extract<GenerateStreamEvent, { type: 'start' }>) => void;
  readonly onPartial?: (event: Extract<GenerateStreamEvent, { type: 'partial' }>) => void;
  readonly onRepairing?: (
    event: Extract<GenerateStreamEvent, { type: 'repairing' }>,
  ) => void;
};

export type GenerateStreamClientResult =
  | {
      readonly ok: true;
      readonly event: Extract<GenerateStreamEvent, { type: 'done' }>;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly message: string;
      readonly code?: string;
      readonly issues?: readonly ValidationIssue[];
      readonly aborted?: boolean;
    };

export async function streamGeneratePageRequest(
  payload: GeneratePageRequest,
  callbacks?: GenerateStreamCallbacks,
  options?: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  },
): Promise<GenerateStreamClientResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      message: 'Generation aborted',
      code: 'REQUEST_ABORTED',
      aborted: true,
    };
  }

  const handleExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      let rawErrorBody: unknown = null;
      try {
        rawErrorBody = await response.json();
      } catch {
        rawErrorBody = null;
      }
      const parsedError = ApiErrorResponseSchema.safeParse(rawErrorBody);
      if (parsedError.success) {
        return {
          ok: false,
          status: response.status,
          message: parsedError.data.error,
          code: parsedError.data.code,
          issues: parsedError.data.issues,
        };
      }
      return {
        ok: false,
        status: response.status,
        message: `Generation request failed with HTTP ${response.status}`,
        code: 'HTTP_ERROR',
      };
    }

    if (!response.body) {
      return {
        ok: false,
        status: response.status,
        message: 'Server returned an empty response stream',
        code: 'EMPTY_STREAM',
      };
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completedEvent: Extract<GenerateStreamEvent, { type: 'done' }> | null = null;

    const processLine = (
      rawLine: string,
    ):
      | { readonly terminalError: GenerateStreamClientResult }
      | null => {
      const trimmed = rawLine.trim();
      if (!trimmed) return null;

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(trimmed);
      } catch {
        return null;
      }

      const eventResult = GenerateStreamEventSchema.safeParse(parsedJson);
      if (!eventResult.success) return null;

      const event = eventResult.data;
      switch (event.type) {
        case 'start':
          callbacks?.onStart?.(event);
          return null;
        case 'partial':
          callbacks?.onPartial?.(event);
          return null;
        case 'repairing':
          callbacks?.onRepairing?.(event);
          return null;
        case 'done':
          completedEvent = event;
          return null;
        case 'error':
          return {
            terminalError: {
              ok: false,
              status: 200,
              message: event.message,
              code: event.code ?? 'LLM_STREAM_ERROR',
              issues: event.issues,
            },
          };
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);

        const outcome = processLine(line);
        if (outcome) {
          await reader.cancel().catch(() => {});
          return outcome.terminalError;
        }
        newlineIndex = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const outcome = processLine(buffer);
      if (outcome) {
        return outcome.terminalError;
      }
    }

    if (!completedEvent) {
      return {
        ok: false,
        status: 500,
        message: 'Generation stream ended unexpectedly before completion',
        code: 'INCOMPLETE_STREAM',
      };
    }

    return { ok: true, event: completedEvent };
  } catch (error) {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        message: 'Generation stopped by user',
        code: 'REQUEST_ABORTED',
        aborted: true,
      };
    }
    if (timedOut) {
      return {
        ok: false,
        status: 408,
        message: `Generation timed out after ${Math.round(timeoutMs / 1000)}s`,
        code: 'REQUEST_TIMEOUT',
      };
    }
    return {
      ok: false,
      status: 0,
      message:
        error instanceof Error
          ? error.message
          : 'Network error while streaming AI response',
      code: 'NETWORK_ERROR',
    };
  } finally {
    clearTimeout(timeoutHandle);
    externalSignal?.removeEventListener('abort', handleExternalAbort);
    if (reader) {
      try {
        reader.releaseLock();
      } catch {
        // Ignore already released lock
      }
    }
  }
}
