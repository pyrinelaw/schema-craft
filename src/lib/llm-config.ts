import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai';
import { z } from 'zod';

/**
 * ─────────────────────────────────────────────────────────────
 * Shared LLM Provider & Environment Resolver
 * ─────────────────────────────────────────────────────────────
 * 統一讀取並校驗 `OPENAI_API_KEY`、可選 `OPENAI_BASE_URL` 與 `OPENAI_MODEL`，
 * 供整頁流式端點與單組件靶向 Patch 端點共同使用，避免重複校驗邏輯。
 */

export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

const LlmEnvSchema = z.object({
  OPENAI_API_KEY: z.string().trim().min(1),
  OPENAI_BASE_URL: z.url().optional(),
  OPENAI_MODEL: z.string().trim().min(1).optional(),
});

export type ResolvedLlmConfig = {
  readonly apiKey: string;
  readonly baseURL?: string;
  readonly model: string;
};

export function resolveLlmConfig():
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
        'OPENAI_API_KEY is missing or invalid. Please configure it in .env or your deployment environment variables.',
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

export function createConfiguredOpenAIProvider(config: ResolvedLlmConfig): OpenAIProvider {
  return createOpenAI({
    apiKey: config.apiKey,
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
  });
}
