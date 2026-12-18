import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { Output, parsePartialJson, streamText } from 'ai';
import { connection } from 'next/server';
import { z } from 'zod';
import {
  extractValidatedTitle,
  parseJsonObjectFromLlmText,
  runSelfCorrectionLoop,
  stripMarkdownJsonFence,
} from '@/lib/ai-guardrail';
import { jsonError, parseJsonBody } from '@/lib/api-response';
import { formatZodIssues } from '@/lib/patch';
import { buildFullPageSystemPrompt, buildFullPageUserPrompt } from '@/lib/prompts';
import { resolveStorefrontAssets } from '@/lib/unsplash';
import {
  GeneratePageRequestSchema,
  type GenerateStreamEvent,
} from '@/schemas/generate';
import { ComponentSchema, type Component } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * POST /api/generate — Streaming 整頁漸進式生成 + Zod 自愈防線端點
 * ─────────────────────────────────────────────────────────────
 * - 串流生成前先檢索 Unsplash 主題圖片（超時或未配置 Key 自動降級預設圖池）
 * - 串流階段逐區塊過濾並推送合法組件至前端，實現畫布即時漸進渲染
 * - 串流結束後將完整輸出交由 `ai-guardrail` 執行 `PageDocumentSchema.safeParse()`，
 *   失敗時萃取精準 `ZodError` 路徑自動重試修復（最多 2 次）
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
      readonly rawTitle: unknown;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 僅用於串流過程中快速挑選已閉合且合法的區塊先行渲染，絕不取代結尾的全量 Zod 防線。
 */
function extractPreviewableComponents(
  rawList: readonly unknown[],
  maxCompleteCount: number,
): Component[] {
  const validComponents: Component[] = [];
  const seenIds = new Set<string>();
  const limit = Math.min(rawList.length, maxCompleteCount);

  for (let index = 0; index < limit; index += 1) {
    const parsed = ComponentSchema.safeParse(rawList[index]);
    if (!parsed.success || seenIds.has(parsed.data.id)) continue;
    seenIds.add(parsed.data.id);
    validComponents.push(parsed.data);
  }
  return validComponents;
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

    const previewTitle = extractValidatedTitle(partialResult.value);
    const rawComponents = Array.isArray(partialResult.value.components)
      ? partialResult.value.components
      : [];

    const completeCandidateCount =
      partialResult.state === 'successful-parse'
        ? rawComponents.length
        : Math.max(0, rawComponents.length - 1);

    const validComponents = extractPreviewableComponents(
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
    const hasTitleUpdate = previewTitle !== undefined && previewTitle !== lastEmittedTitle;
    const hasPendingChange = pendingType !== lastEmittedPendingType;

    if (hasNewComponent || hasTitleUpdate || hasPendingChange) {
      lastEmittedValidCount = validComponents.length;
      if (previewTitle !== undefined) lastEmittedTitle = previewTitle;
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

  if (finishReason === 'interrupted' && accumulatedText.trim().length <= 24) {
    return {
      kind: 'interrupted',
      finishReason,
      textLen: accumulatedText.length,
      tail: accumulatedText.slice(-300),
    };
  }

  const directParsedRoot = parseJsonObjectFromLlmText(accumulatedText);
  const finalParsed = directParsedRoot
    ? null
    : await parsePartialJson(stripMarkdownJsonFence(accumulatedText));
  const finalRoot =
    directParsedRoot ??
    (finalParsed &&
    (finalParsed.state === 'successful-parse' || finalParsed.state === 'repaired-parse') &&
    isRecord(finalParsed.value)
      ? finalParsed.value
      : latestValidRootValue);

  if (
    finishReason === 'interrupted' &&
    (!finalRoot ||
      !Array.isArray(finalRoot.components) ||
      extractPreviewableComponents(finalRoot.components, finalRoot.components.length).length === 0)
  ) {
    return {
      kind: 'interrupted',
      finishReason,
      textLen: accumulatedText.length,
      tail: accumulatedText.slice(-300),
    };
  }

  return {
    kind: 'completed',
    rawTitle: finalRoot?.title ?? lastEmittedTitle,
    rawComponents: finalRoot && Array.isArray(finalRoot.components) ? finalRoot.components : [],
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

        if (!finalOutcome || finalOutcome.kind !== 'completed') {
          sendEvent({
            type: 'error',
            code: 'LLM_STREAM_INTERRUPTED',
            message:
              'Upstream AI stream was interrupted before generating components. Please try again.',
          });
          closeSafely();
          return;
        }

        const guardrailResult = await runSelfCorrectionLoop({
          provider,
          model: config.model,
          userPrompt: parsedRequest.data.prompt,
          pageId: parsedRequest.data.pageId,
          initialTitle: finalOutcome.rawTitle,
          initialRawComponents: finalOutcome.rawComponents,
          initialRawText: finalOutcome.accumulatedText,
          assets: resolvedAssets,
          signal: combinedSignal,
          onRepairing: ({ attempt, maxAttempts, issues }) => {
            sendEvent({
              type: 'repairing',
              attempt,
              maxAttempts,
              issues: [...issues],
            });
          },
        });

        if (combinedSignal.aborted) {
          closeSafely();
          return;
        }

        if (!guardrailResult.ok) {
          sendEvent({
            type: 'error',
            code: guardrailResult.code,
            message: guardrailResult.message,
            issues: [...guardrailResult.issues],
          });
          closeSafely();
          return;
        }

        sendEvent({
          type: 'done',
          ...(guardrailResult.title ? { title: guardrailResult.title } : {}),
          components: guardrailResult.components,
          validCount: guardrailResult.components.length,
          droppedCount: guardrailResult.droppedCount,
          validationStatus: guardrailResult.validationStatus,
          repairAttempts: guardrailResult.repairAttempts,
          ...(guardrailResult.repairedFromIssues &&
          guardrailResult.repairedFromIssues.length > 0
            ? { repairedFromIssues: [...guardrailResult.repairedFromIssues] }
            : {}),
          ...(guardrailResult.issues.length > 0
            ? { issues: [...guardrailResult.issues] }
            : {}),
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
