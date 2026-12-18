import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { Output, parsePartialJson, streamText } from 'ai';
import { connection } from 'next/server';
import { z } from 'zod';
import { jsonError, parseJsonBody } from '@/lib/api-response';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { buildFullPageSystemPrompt, buildFullPageUserPrompt } from '@/lib/prompts';
import { resolveStorefrontAssets } from '@/lib/unsplash';
import {
  GeneratePageRequestSchema,
  type GenerateStreamEvent,
} from '@/schemas/generate';
import { ComponentSchema, PageDocumentSchema, type Component } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * POST /api/generate — Streaming 整頁漸進式生成端點
 * ─────────────────────────────────────────────────────────────
 * - 串流生成前先檢索 Unsplash 主題圖片（超時或未配置 Key 自動降級預設圖池）
 * - 使用 Vercel AI SDK (`streamText` + `Output.json()`) 兼容 OpenAI 與 Gemini OpenAI-compat
 * - 邊讀取串流增量並解析 `parsePartialJson`，每當一個完整組件成形並通過 `ComponentSchema.safeParse()`
 *   即立刻透過 NDJSON 推送給前端，實現工作台逐區塊漸進渲染
 * - 若上游 SSE 在吐出任何有效組件前意外 `interrupted` 斷流，自動補償重連 1 次
 */

const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const STREAM_TIMEOUT_MS = 60_000;
const FIRST_CHUNK_TIMEOUT_MS = 25_000;
const MAX_INTERRUPTED_RECOVERY_ATTEMPTS = 1;

const LlmEnvSchema = z.object({
  OPENAI_API_KEY: z.string().trim().min(1),
  OPENAI_BASE_URL: z.url().optional(),
  OPENAI_MODEL: z.string().trim().min(1).optional(),
});

type ResolvedLlmConfig = {
  readonly apiKey: string;
  readonly baseURL?: string;
  readonly model: string;
};

type StreamAttemptOutcome =
  | { readonly kind: 'aborted' }
  | { readonly kind: 'stream-error'; readonly code: string; readonly message: string }
  | {
      readonly kind: 'interrupted';
      readonly finishReason: string | undefined;
      readonly textLen: number;
      readonly tail: string;
    }
  | {
      readonly kind: 'completed';
      readonly title: string | undefined;
      readonly rawComponents: readonly unknown[];
      readonly ttftMs: number | null;
      readonly finishReason: string | undefined;
      readonly accumulatedText: string;
    };

function resolveLlmConfig():
  | { readonly ok: true; readonly config: ResolvedLlmConfig }
  | { readonly ok: false; readonly message: string } {
  const rawBaseUrl = process.env.OPENAI_BASE_URL?.trim();
  const rawModel = process.env.OPENAI_MODEL?.trim();

  const parsed = LlmEnvSchema.safeParse({
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    OPENAI_BASE_URL: rawBaseUrl ? rawBaseUrl : undefined,
    OPENAI_MODEL: rawModel ? rawModel : undefined,
  });

  if (!parsed.success) {
    return {
      ok: false,
      message:
        'OPENAI_API_KEY is missing or invalid. Please configure it in .env (or Vercel Environment Variables).',
    };
  }

  return {
    ok: true,
    config: {
      apiKey: parsed.data.OPENAI_API_KEY,
      baseURL: parsed.data.OPENAI_BASE_URL,
      model: parsed.data.OPENAI_MODEL ?? DEFAULT_OPENAI_MODEL,
    },
  };
}

function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trimStart();
  if (!trimmed.startsWith('```')) return rawText;
  const firstNewlineIndex = trimmed.indexOf('\n');
  if (firstNewlineIndex < 0) return rawText;
  const withoutOpenFence = trimmed.slice(firstNewlineIndex + 1);
  return withoutOpenFence.replace(/\n?```\s*$/, '');
}

function tryParseCompleteJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = stripMarkdownJsonFence(rawText).trim();
  const candidates = [cleaned];

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = cleaned.slice(firstBrace, lastBrace + 1);
    if (sliced !== cleaned) {
      candidates.push(sliced);
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed) && Array.isArray(parsed.components)) {
        return parsed;
      }
    } catch {
      // 繼續嘗試下一個候選截斷區間
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractValidatedFinalizedComponents(
  rawList: readonly unknown[],
  maxCompleteCount: number,
): {
  readonly validComponents: Component[];
  readonly droppedCount: number;
  readonly issues: ValidationIssue[];
} {
  const validComponents: Component[] = [];
  const seenIds = new Set<string>();
  const issues: ValidationIssue[] = [];
  let droppedCount = 0;

  const limit = Math.min(rawList.length, maxCompleteCount);
  for (let index = 0; index < limit; index += 1) {
    const candidate = rawList[index];
    const parsed = ComponentSchema.safeParse(candidate);
    if (!parsed.success) {
      droppedCount += 1;
      for (const issue of formatZodIssues(parsed.error)) {
        issues.push({
          path: `components.${index}.${issue.path}`,
          message: issue.message,
          code: issue.code,
        });
      }
      continue;
    }

    if (seenIds.has(parsed.data.id)) {
      droppedCount += 1;
      issues.push({
        path: `components.${index}.id`,
        message: `Duplicate component id "${parsed.data.id}" skipped`,
        code: 'custom',
      });
      continue;
    }

    seenIds.add(parsed.data.id);
    validComponents.push(parsed.data);
  }

  return { validComponents, droppedCount, issues };
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (isRecord(error) && typeof error.message === 'string') {
    return error.message;
  }
  return 'Unexpected error while streaming from LLM provider';
}

function extractTitleCandidate(rootValue: Record<string, unknown>): string | undefined {
  if (typeof rootValue.title !== 'string') return undefined;
  const parsedTitle = PageDocumentSchema.shape.title.safeParse(rootValue.title);
  return parsedTitle.success ? parsedTitle.data : undefined;
}

async function executeStreamAttempt(options: {
  readonly provider: OpenAIProvider;
  readonly model: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly startedAtMs: number;
  readonly signal: AbortSignal;
  readonly sendEvent: (event: GenerateStreamEvent) => void;
}): Promise<StreamAttemptOutcome> {
  const result = streamText({
    model: options.provider.chat(options.model),
    system: options.systemPrompt,
    prompt: options.userPrompt,
    output: Output.json({
      name: 'StorefrontPage',
      description: 'Generated e-commerce page title and ordered components array',
    }),
    temperature: 0.4,
    maxRetries: 1,
    timeout: {
      totalMs: STREAM_TIMEOUT_MS,
      chunkMs: FIRST_CHUNK_TIMEOUT_MS,
    },
    abortSignal: options.signal,
  });

  let accumulatedText = '';
  let ttftMs: number | null = null;
  let finishReason: string | undefined;
  let lastEmittedTitle: string | undefined;
  let lastEmittedValidCount = -1;
  let lastEmittedPendingType: string | undefined;
  let latestValidRootValue: Record<string, unknown> | null = null;

  for await (const part of result.fullStream) {
    if (options.signal.aborted) {
      return { kind: 'aborted' };
    }

    if (part.type === 'finish') {
      finishReason = part.finishReason;
    }

    if (part.type === 'error') {
      const errMessage = extractErrorMessage(part.error);
      console.error('[api/generate] fullStream error part', {
        model: options.model,
        errMessage,
      });
      return {
        kind: 'stream-error',
        code: 'LLM_STREAM_ERROR',
        message: errMessage,
      };
    }

    if (part.type !== 'text-delta') continue;

    if (ttftMs === null && part.text.length > 0) {
      ttftMs = Date.now() - options.startedAtMs;
    }
    accumulatedText += part.text;

    const cleanedText = stripMarkdownJsonFence(accumulatedText);
    const partialResult = await parsePartialJson(cleanedText);

    if (
      (partialResult.state !== 'repaired-parse' &&
        partialResult.state !== 'successful-parse') ||
      !isRecord(partialResult.value)
    ) {
      continue;
    }

    if (
      Array.isArray(partialResult.value.components) &&
      (!latestValidRootValue ||
        !Array.isArray(latestValidRootValue.components) ||
        partialResult.value.components.length >= latestValidRootValue.components.length)
    ) {
      latestValidRootValue = partialResult.value;
    }
    const rawTitle = extractTitleCandidate(partialResult.value);
    const rawComponents = Array.isArray(partialResult.value.components)
      ? partialResult.value.components
      : [];

    const completeCandidateCount =
      partialResult.state === 'successful-parse'
        ? rawComponents.length
        : Math.max(0, rawComponents.length - 1);

    const { validComponents } = extractValidatedFinalizedComponents(
      rawComponents,
      completeCandidateCount,
    );

    const lastRawElement =
      partialResult.state === 'repaired-parse' && rawComponents.length > 0
        ? rawComponents[rawComponents.length - 1]
        : null;
    const pendingType =
      isRecord(lastRawElement) && typeof lastRawElement.type === 'string'
        ? lastRawElement.type
        : undefined;

    const hasNewComponent = validComponents.length > lastEmittedValidCount;
    const hasTitleUpdate = rawTitle !== undefined && rawTitle !== lastEmittedTitle;
    const hasPendingChange = pendingType !== lastEmittedPendingType;

    if (hasNewComponent || hasTitleUpdate || hasPendingChange) {
      lastEmittedValidCount = validComponents.length;
      if (rawTitle !== undefined) lastEmittedTitle = rawTitle;
      lastEmittedPendingType = pendingType;

      options.sendEvent({
        type: 'partial',
        ...(lastEmittedTitle ? { title: lastEmittedTitle } : {}),
        components: validComponents,
        ...(pendingType ? { pendingType } : {}),
        validCount: validComponents.length,
      });
    }
  }

  if (options.signal.aborted) {
    return { kind: 'aborted' };
  }

  const directParsedRoot = tryParseCompleteJsonObject(accumulatedText);
  const finalParsed = directParsedRoot
    ? null
    : await parsePartialJson(stripMarkdownJsonFence(accumulatedText));
  const finalRoot =
    directParsedRoot ??
    (finalParsed &&
    (finalParsed.state === 'successful-parse' || finalParsed.state === 'repaired-parse') &&
    isRecord(finalParsed.value) &&
    Array.isArray(finalParsed.value.components)
      ? finalParsed.value
      : latestValidRootValue);

  if (!finalRoot || !Array.isArray(finalRoot.components)) {
    return {
      kind: 'interrupted',
      finishReason,
      textLen: accumulatedText.length,
      tail: accumulatedText.slice(-300),
    };
  }

  if (finishReason === 'interrupted' && lastEmittedValidCount <= 0) {
    const check = extractValidatedFinalizedComponents(
      finalRoot.components,
      finalRoot.components.length,
    );
    if (check.validComponents.length === 0) {
      return {
        kind: 'interrupted',
        finishReason,
        textLen: accumulatedText.length,
        tail: accumulatedText.slice(-300),
      };
    }
  }

  return {
    kind: 'completed',
    title: extractTitleCandidate(finalRoot) ?? lastEmittedTitle,
    rawComponents: finalRoot.components,
    ttftMs,
    finishReason,
    accumulatedText,
  };
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsedRequest = GeneratePageRequestSchema.safeParse(bodyResult.data);
  if (!parsedRequest.success) {
    const issues = formatZodIssues(parsedRequest.error);
    return jsonError(
      400,
      issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid generation request',
      { code: 'INVALID_REQUEST', issues },
    );
  }

  const envConfig = resolveLlmConfig();
  if (!envConfig.ok) {
    return jsonError(503, envConfig.message, { code: 'AI_CONFIG_MISSING' });
  }

  const { config } = envConfig;
  const provider = createOpenAI({
    apiKey: config.apiKey,
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
  });

  const startedAtMs = Date.now();
  const encoder = new TextEncoder();
  const timeoutSignal = AbortSignal.timeout(STREAM_TIMEOUT_MS);
  const combinedSignal = AbortSignal.any([request.signal, timeoutSignal]);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let isClosed = false;

      const closeSafely = () => {
        if (isClosed) return;
        isClosed = true;
        try {
          controller.close();
        } catch {
          // 忽略已關閉串流重複關閉
        }
      };

      const sendEvent = (event: GenerateStreamEvent) => {
        if (isClosed || request.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          isClosed = true;
        }
      };

      const handleClientAbort = () => {
        closeSafely();
      };

      const handleServerTimeout = () => {
        console.error('[api/generate] stream timed out', {
          model: config.model,
          baseURL: config.baseURL ?? 'default',
          elapsedMs: Date.now() - startedAtMs,
        });
        sendEvent({
          type: 'error',
          code: 'LLM_TIMEOUT',
          message: `Generation timed out after ${Math.round(STREAM_TIMEOUT_MS / 1000)}s.`,
        });
        closeSafely();
      };

      request.signal.addEventListener('abort', handleClientAbort, { once: true });
      timeoutSignal.addEventListener('abort', handleServerTimeout, { once: true });

      try {
        sendEvent({
          type: 'start',
          model: config.model,
          startedAt: new Date(startedAtMs).toISOString(),
        });

        const resolvedAssets = await resolveStorefrontAssets(parsedRequest.data.prompt, {
          signal: combinedSignal,
        });
        if (combinedSignal.aborted) {
          closeSafely();
          return;
        }

        const systemPrompt = buildFullPageSystemPrompt(resolvedAssets);
        const userPrompt = buildFullPageUserPrompt({
          prompt: parsedRequest.data.prompt,
          currentTitle: parsedRequest.data.currentTitle,
        });

        let finalOutcome: StreamAttemptOutcome | null = null;
        for (let attempt = 1; attempt <= MAX_INTERRUPTED_RECOVERY_ATTEMPTS + 1; attempt += 1) {
          const outcome = await executeStreamAttempt({
            provider,
            model: config.model,
            systemPrompt,
            userPrompt,
            startedAtMs,
            signal: combinedSignal,
            sendEvent,
          });

          if (outcome.kind === 'aborted') {
            closeSafely();
            return;
          }

          if (outcome.kind === 'stream-error') {
            sendEvent({
              type: 'error',
              code: outcome.code,
              message: outcome.message,
            });
            closeSafely();
            return;
          }

          if (outcome.kind === 'interrupted') {
            console.warn('[api/generate] stream interrupted before component output', {
              attempt,
              model: config.model,
              finishReason: outcome.finishReason,
              textLen: outcome.textLen,
              tail: outcome.tail,
            });
            finalOutcome = outcome;
            if (attempt <= MAX_INTERRUPTED_RECOVERY_ATTEMPTS && !combinedSignal.aborted) {
              continue;
            }
            break;
          }

          finalOutcome = outcome;
          break;
        }

        if (!finalOutcome || finalOutcome.kind === 'interrupted') {
          const isUpstreamInterrupted =
            finalOutcome?.kind === 'interrupted' &&
            finalOutcome.finishReason === 'interrupted';

          sendEvent({
            type: 'error',
            code: isUpstreamInterrupted ? 'LLM_STREAM_INTERRUPTED' : 'INVALID_AI_OUTPUT',
            message: isUpstreamInterrupted
              ? 'Upstream AI stream was interrupted before generating components. Please try again.'
              : 'Model output did not contain a valid components array.',
          });
          closeSafely();
          return;
        }

        if (finalOutcome.kind !== 'completed') {
          closeSafely();
          return;
        }

        const { validComponents, droppedCount, issues } = extractValidatedFinalizedComponents(
          finalOutcome.rawComponents,
          finalOutcome.rawComponents.length,
        );

        if (droppedCount > 0) {
          console.warn('[api/generate] dropped invalid components', {
            model: config.model,
            finishReason: finalOutcome.finishReason,
            droppedCount,
            issues,
            textLen: finalOutcome.accumulatedText.length,
            tail: finalOutcome.accumulatedText.slice(-250),
          });
        }

        if (validComponents.length === 0) {
          sendEvent({
            type: 'error',
            code: 'NO_VALID_COMPONENTS',
            message:
              'Generated components failed Zod schema validation. Please refine your prompt and retry.',
            issues,
          });
          closeSafely();
          return;
        }

        sendEvent({
          type: 'done',
          ...(finalOutcome.title ? { title: finalOutcome.title } : {}),
          components: validComponents,
          validCount: validComponents.length,
          droppedCount,
          ...(issues.length > 0 ? { issues } : {}),
          ttftMs: finalOutcome.ttftMs,
          latencyMs: Date.now() - startedAtMs,
        });
      } catch (error) {
        if (!combinedSignal.aborted) {
          sendEvent({
            type: 'error',
            code: 'LLM_REQUEST_FAILED',
            message: extractErrorMessage(error),
          });
        }
      } finally {
        request.signal.removeEventListener('abort', handleClientAbort);
        timeoutSignal.removeEventListener('abort', handleServerTimeout);
        closeSafely();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
