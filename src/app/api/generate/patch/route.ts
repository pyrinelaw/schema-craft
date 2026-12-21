import { generateText, NoObjectGeneratedError, Output } from 'ai';
import { connection } from 'next/server';
import {
  extractPatchPayloadFromLlmText,
  normalizeTokenUsage,
  runComponentPatchSelfCorrectionLoop,
} from '@/lib/ai-guardrail';
import { jsonError, jsonNoStore, parseJsonBody } from '@/lib/api-response';
import {
  createConfiguredOpenAIProvider,
  resolveLlmConfig,
} from '@/lib/llm-config';
import { formatZodIssues } from '@/lib/patch';
import {
  buildComponentPatchSystemPrompt,
  buildComponentPatchUserPrompt,
} from '@/lib/prompts';
import { resolveStorefrontAssets } from '@/lib/unsplash';
import {
  GenerateComponentPatchRequestSchema,
  type GenerateComponentPatchResponse,
  type TokenUsage,
} from '@/schemas/generate';

/**
 * ─────────────────────────────────────────────────────────────
 * POST /api/generate/patch — 單組件靶向 RFC 6902 JSON Patch 端點
 * ─────────────────────────────────────────────────────────────
 * - 僅接收目標組件索引 `targetIndex`、單組件結構 `component` 與自然語言修改指令
 * - 強制模型僅輸出 `/draftComponents/<targetIndex>/props/...` 路徑內的標準 RFC 6902 補丁
 * - 透過隔離沙盒試算 `applyValidatedPatch()` 與最多 2 輪自愈防線確保頁面其餘組件零變動
 */

// 顯式聲明路由最大執行預算 60s（配合 45s Patch 與最多 2 輪自愈防線）
export const maxDuration = 60;

const PATCH_TIMEOUT_MS = 45_000;
const IMAGE_HINT_PATTERN = /圖|图|照片|背景|圖片|图片|封面|image|photo|picture|bg|background/i;

export async function POST(request: Request): Promise<Response> {
  await connection();

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsedRequest = GenerateComponentPatchRequestSchema.safeParse(bodyResult.data);
  if (!parsedRequest.success) {
    const issues = formatZodIssues(parsedRequest.error);
    return jsonError(
      400,
      issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid patch generation request',
      { code: 'INVALID_REQUEST', issues },
    );
  }

  const envConfig = resolveLlmConfig();
  if (!envConfig.ok) {
    return jsonError(503, envConfig.message, { code: 'AI_CONFIG_MISSING' });
  }

  const { prompt, targetIndex, component } = parsedRequest.data;
  const { config } = envConfig;
  const provider = createConfiguredOpenAIProvider(config);
  const startedAtMs = Date.now();
  const combinedSignal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(PATCH_TIMEOUT_MS),
  ]);

  try {
    const assets = IMAGE_HINT_PATTERN.test(prompt)
      ? await resolveStorefrontAssets(prompt, { signal: combinedSignal })
      : undefined;

    const systemPrompt = buildComponentPatchSystemPrompt({
      componentType: component.type,
      targetIndex,
      assets,
    });
    const userPrompt = buildComponentPatchUserPrompt({
      prompt,
      targetIndex,
      component,
    });

    let rawText = '';
    let initialUsage: TokenUsage | undefined;
    try {
      const llmResult = await generateText({
        model: provider.chat(config.model),
        system: systemPrompt,
        prompt: userPrompt,
        output: Output.json({
          name: 'ComponentJsonPatch',
          description: 'JSON object containing RFC 6902 patch array under "patch" key',
        }),
        temperature: 0.2,
        maxRetries: 1,
        abortSignal: combinedSignal,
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

    const extracted = extractPatchPayloadFromLlmText(rawText);
    const guardrailResult = await runComponentPatchSelfCorrectionLoop({
      provider,
      model: config.model,
      userPrompt: prompt,
      targetIndex,
      targetComponent: component,
      initialRawPatch: extracted.rawPatch,
      initialBrokenContainer: extracted.rawContainer,
      initialUsage,
      assets,
      signal: combinedSignal,
    });

    if (!guardrailResult.ok) {
      return jsonError(422, guardrailResult.message, {
        code: guardrailResult.code,
        issues: guardrailResult.issues,
      });
    }

    const responsePayload: GenerateComponentPatchResponse = {
      model: config.model,
      componentId: component.id,
      componentType: component.type,
      targetIndex,
      patch: guardrailResult.patch,
      repairAttempts: guardrailResult.repairAttempts,
      ...(guardrailResult.repairedFromIssues &&
      guardrailResult.repairedFromIssues.length > 0
        ? { repairedFromIssues: [...guardrailResult.repairedFromIssues] }
        : {}),
      latencyMs: Date.now() - startedAtMs,
      ...(guardrailResult.usage ? { usage: guardrailResult.usage } : {}),
    };

    return jsonNoStore(responsePayload);
  } catch (error) {
    if (request.signal.aborted) {
      return jsonError(499, 'Patch request aborted by client', {
        code: 'REQUEST_ABORTED',
      });
    }
    const message =
      error instanceof Error ? error.message : 'Failed to generate component patch';
    console.error('[api/generate/patch] failed', { model: config.model, message });
    return jsonError(502, message, { code: 'LLM_PATCH_ERROR' });
  }
}
