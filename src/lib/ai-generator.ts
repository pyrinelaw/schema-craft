import { generateText, NoObjectGeneratedError, Output, parsePartialJson } from 'ai';
import {
  normalizeTokenUsage,
  parseJsonObjectFromLlmText,
  runSelfCorrectionLoop,
  stripMarkdownJsonFence,
} from '@/lib/ai-guardrail';
import {
  createConfiguredOpenAIProvider,
  resolveLlmConfig,
} from '@/lib/llm-config';
import type { ValidationIssue } from '@/lib/patch';
import { buildFullPageSystemPrompt, buildFullPageUserPrompt } from '@/lib/prompts';
import { resolveStorefrontAssets } from '@/lib/unsplash';
import type { GuardrailValidationStatus, TokenUsage } from '@/schemas/generate';
import { PageIdSchema, type Component } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * Shared Non-Streaming Storefront Page Generator + Zod Guardrail
 * ─────────────────────────────────────────────────────────────
 * 供 `/api/mcp` Tool (`generate_storefront_page`) 與非串流呼叫方使用，
 * 完整復用 Unsplash 配圖檢索、Code-as-Schema Prompt 與最多 2 輪自愈防線。
 */

export type GeneratedStorefrontOutcome =
  | {
      readonly ok: true;
      readonly model: string;
      readonly title: string | undefined;
      readonly components: Component[];
      readonly validationStatus: GuardrailValidationStatus;
      readonly repairAttempts: number;
      readonly droppedCount: number;
      readonly issues: readonly ValidationIssue[];
      readonly repairedFromIssues?: readonly ValidationIssue[];
      readonly usage?: TokenUsage;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly code:
        | 'AI_CONFIG_MISSING'
        | 'GUARDRAIL_VALIDATION_FAILED'
        | 'LLM_REQUEST_FAILED';
      readonly message: string;
      readonly issues?: readonly ValidationIssue[];
      readonly usage?: TokenUsage;
      readonly latencyMs: number;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 從自然語言主題或時間戳推導符合 `PageIdSchema` 的 URL-safe kebab-case slug。
 */
export function deriveGeneratedPageSlug(prompt: string, title?: string): string {
  const candidateSource = title && title.trim().length > 0 ? title : prompt;
  const asciiSlug = candidateSource
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');

  const suffix = `${Date.now().toString(36).slice(-4)}-${Math.random().toString(36).slice(2, 6)}`;
  const rawSlug = asciiSlug.length >= 3 ? `${asciiSlug}-${suffix}` : `mcp-page-${suffix}`;
  const parsed = PageIdSchema.safeParse(rawSlug);
  return parsed.success ? parsed.data : `mcp-page-${Date.now().toString(36)}`;
}

export async function generateValidatedStorefrontPage(options: {
  readonly prompt: string;
  readonly pageId?: string;
  readonly currentTitle?: string;
  readonly signal: AbortSignal;
}): Promise<GeneratedStorefrontOutcome> {
  const startedAtMs = Date.now();
  const envConfig = resolveLlmConfig();
  if (!envConfig.ok) {
    return {
      ok: false,
      code: 'AI_CONFIG_MISSING',
      message: envConfig.message,
      latencyMs: Date.now() - startedAtMs,
    };
  }

  const { config } = envConfig;
  const provider = createConfiguredOpenAIProvider(config);

  try {
    const resolvedAssets = await resolveStorefrontAssets(options.prompt, {
      signal: options.signal,
    });
    const systemPrompt = buildFullPageSystemPrompt(resolvedAssets);
    const userPrompt = buildFullPageUserPrompt({
      prompt: options.prompt,
      currentTitle: options.currentTitle,
    });

    let rawText = '';
    let initialUsage: TokenUsage | undefined;

    try {
      const llmResult = await generateText({
        model: provider.chat(config.model),
        system: systemPrompt,
        prompt: userPrompt,
        output: Output.json({
          name: 'StorefrontPage',
          description: 'Generated e-commerce page title and ordered components array',
        }),
        temperature: 0.35,
        maxRetries: 1,
        abortSignal: options.signal,
      });
      rawText = llmResult.text;
      initialUsage = normalizeTokenUsage(llmResult.usage);
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) && typeof error.text === 'string') {
        rawText = error.text;
        initialUsage = normalizeTokenUsage(error.usage);
      } else {
        throw error;
      }
    }

    const directRoot = parseJsonObjectFromLlmText(rawText);
    const partialRoot = directRoot
      ? null
      : await parsePartialJson(stripMarkdownJsonFence(rawText));
    const parsedRoot =
      directRoot ??
      (partialRoot &&
      (partialRoot.state === 'successful-parse' || partialRoot.state === 'repaired-parse') &&
      isRecord(partialRoot.value)
        ? partialRoot.value
        : null);

    const guardrailResult = await runSelfCorrectionLoop({
      provider,
      model: config.model,
      userPrompt: options.prompt,
      pageId: options.pageId,
      initialTitle: parsedRoot?.title,
      initialRawComponents:
        parsedRoot && Array.isArray(parsedRoot.components) ? parsedRoot.components : [],
      initialRawText: rawText,
      initialUsage,
      assets: resolvedAssets,
      signal: options.signal,
    });

    if (!guardrailResult.ok) {
      return {
        ok: false,
        code: guardrailResult.code,
        message: guardrailResult.message,
        issues: guardrailResult.issues,
        usage: guardrailResult.usage,
        latencyMs: Date.now() - startedAtMs,
      };
    }

    return {
      ok: true,
      model: config.model,
      title: guardrailResult.title,
      components: guardrailResult.components,
      validationStatus: guardrailResult.validationStatus,
      repairAttempts: guardrailResult.repairAttempts,
      droppedCount: guardrailResult.droppedCount,
      issues: guardrailResult.issues,
      repairedFromIssues: guardrailResult.repairedFromIssues,
      usage: guardrailResult.usage,
      latencyMs: Date.now() - startedAtMs,
    };
  } catch (error) {
    return {
      ok: false,
      code: 'LLM_REQUEST_FAILED',
      message:
        error instanceof Error
          ? error.message
          : 'Unexpected error while generating storefront page',
      latencyMs: Date.now() - startedAtMs,
    };
  }
}
