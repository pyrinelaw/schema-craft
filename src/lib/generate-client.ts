import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { ApiErrorResponseSchema } from '@/schemas/api';
import {
  GenerateComponentPatchResponseSchema,
  GenerateStreamEventSchema,
  type GenerateComponentPatchRequest,
  type GenerateComponentPatchResponse,
  type GeneratePageRequest,
  type GenerateStreamEvent,
} from '@/schemas/generate';

/**
 * ─────────────────────────────────────────────────────────────
 * AI Page Generation & Targeted Patch Client
 * ─────────────────────────────────────────────────────────────
 * 封裝對 `/api/generate` 與 `/api/generate/patch` 的請求與 Zod 回應校驗：
 * - 支援外部 `AbortSignal` 主動停止與整體超時保護
 * - 整頁串流逐行經 `GenerateStreamEventSchema.safeParse()` 校驗
 * - 單組件靶向補丁回應經 `GenerateComponentPatchResponseSchema.safeParse()` 校驗
 */

const DEFAULT_STREAM_TIMEOUT_MS = 95_000;
const DEFAULT_PATCH_TIMEOUT_MS = 50_000;

export type GenerateStreamCallbacks = {
  readonly onStart?: (event: Extract<GenerateStreamEvent, { type: 'start' }>) => void;
  readonly onPartial?: (event: Extract<GenerateStreamEvent, { type: 'partial' }>) => void;
  readonly onRepairing?: (
    event: Extract<GenerateStreamEvent, { type: 'repairing' }>,
  ) => void;
};

export type ApiCallFailure = {
  readonly ok: false;
  readonly status: number;
  readonly message: string;
  readonly code?: string;
  readonly issues?: readonly ValidationIssue[];
  readonly aborted?: boolean;
};

export type GenerateStreamClientResult =
  | {
      readonly ok: true;
      readonly event: Extract<GenerateStreamEvent, { type: 'done' }>;
    }
  | ApiCallFailure;

export type GeneratePatchClientResult =
  | {
      readonly ok: true;
      readonly data: GenerateComponentPatchResponse;
    }
  | ApiCallFailure;

async function parseErrorResponse(response: Response): Promise<ApiCallFailure> {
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

function createRequestAbortGuard(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): {
  readonly controller: AbortController;
  readonly isTimedOut: () => boolean;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const handleExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    controller,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timeoutHandle);
      externalSignal?.removeEventListener('abort', handleExternalAbort);
    },
  };
}

export async function streamGeneratePageRequest(
  payload: GeneratePageRequest,
  callbacks?: GenerateStreamCallbacks,
  options?: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  },
): Promise<GenerateStreamClientResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;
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

  const guard = createRequestAbortGuard(timeoutMs, externalSignal);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      signal: guard.controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return parseErrorResponse(response);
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
    if (guard.isTimedOut()) {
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
    guard.cleanup();
    if (reader) {
      try {
        reader.releaseLock();
      } catch {
        // Ignore already released lock
      }
    }
  }
}

export async function generateComponentPatchRequest(
  payload: GenerateComponentPatchRequest,
  options?: {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  },
): Promise<GeneratePatchClientResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_PATCH_TIMEOUT_MS;
  const externalSignal = options?.signal;

  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      message: 'Component patch aborted',
      code: 'REQUEST_ABORTED',
      aborted: true,
    };
  }

  const guard = createRequestAbortGuard(timeoutMs, externalSignal);

  try {
    const response = await fetch('/api/generate/patch', {
      method: 'POST',
      signal: guard.controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return parseErrorResponse(response);
    }

    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }

    const parsed = GenerateComponentPatchResponseSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issues = formatZodIssues(parsed.error);
      return {
        ok: false,
        status: response.status,
        message: issues[0]
          ? `Invalid patch response (${issues[0].path}: ${issues[0].message})`
          : 'Unexpected patch API response format',
        code: 'INVALID_API_RESPONSE',
        issues,
      };
    }

    return { ok: true, data: parsed.data };
  } catch (error) {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        message: 'Patch request stopped by user',
        code: 'REQUEST_ABORTED',
        aborted: true,
      };
    }
    if (guard.isTimedOut()) {
      return {
        ok: false,
        status: 408,
        message: `Patch generation timed out after ${Math.round(timeoutMs / 1000)}s`,
        code: 'REQUEST_TIMEOUT',
      };
    }
    return {
      ok: false,
      status: 0,
      message:
        error instanceof Error
          ? error.message
          : 'Network error while generating component patch',
      code: 'NETWORK_ERROR',
    };
  } finally {
    guard.cleanup();
  }
}
