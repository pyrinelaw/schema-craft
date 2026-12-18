import type { OpenAIProvider } from '@ai-sdk/openai';
import { generateText, NoObjectGeneratedError, Output, parsePartialJson } from 'ai';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { buildFullPageSystemPrompt } from '@/lib/prompts';
import type { ResolvedStorefrontAssets } from '@/lib/unsplash';
import type { GuardrailValidationStatus } from '@/schemas/generate';
import { ComponentSchema, PageDocumentSchema, type Component } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * Zod Write Guardrail & Self-Correction Loop
 * ─────────────────────────────────────────────────────────────
 * 確定性寫入防線：
 * 1. 對模型完整輸出執行 `PageDocumentSchema.safeParse()` 全量校驗
 * 2. 失敗時自動萃取精準 `ZodError` 路徑與原因，組裝修復 Prompt 觸發重試（最多 2 次）
 * 3. 若重試 2 次仍存在局部欄位錯誤，安全萃取合法組件子集確保進入狀態機與資料庫的資料 100% 合法；
 *    若無任何合法區塊則攔截本次輸出並回傳完整診斷訊息
 */

export const MAX_REPAIR_ATTEMPTS = 2;
const REPAIR_STEP_TIMEOUT_MS = 25_000;
const MAX_DIAGNOSTIC_ISSUES = 12;
const MAX_BROKEN_JSON_CHARS = 12_000;

export type PageValidationResult =
  | {
      readonly ok: true;
      readonly title: string | undefined;
      readonly components: Component[];
    }
  | {
      readonly ok: false;
      readonly issues: readonly ValidationIssue[];
    };

export type ValidSubsetResult = {
  readonly validComponents: Component[];
  readonly droppedCount: number;
  readonly issues: readonly ValidationIssue[];
};

export type GuardrailRepairExecutor = (options: {
  readonly systemPrompt: string;
  readonly repairPrompt: string;
  readonly signal: AbortSignal;
}) => Promise<string>;

export type GuardrailLoopSuccess = {
  readonly ok: true;
  readonly validationStatus: GuardrailValidationStatus;
  readonly repairAttempts: number;
  readonly title: string | undefined;
  readonly components: Component[];
  readonly droppedCount: number;
  readonly issues: readonly ValidationIssue[];
  readonly repairedFromIssues?: readonly ValidationIssue[];
};

export type GuardrailLoopFailure = {
  readonly ok: false;
  readonly code: 'GUARDRAIL_VALIDATION_FAILED';
  readonly message: string;
  readonly repairAttempts: number;
  readonly issues: readonly ValidationIssue[];
};

export type GuardrailLoopResult = GuardrailLoopSuccess | GuardrailLoopFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trimStart();
  if (!trimmed.startsWith('```')) return rawText;
  const firstNewlineIndex = trimmed.indexOf('\n');
  if (firstNewlineIndex < 0) return rawText;
  const withoutOpenFence = trimmed.slice(firstNewlineIndex + 1);
  return withoutOpenFence.replace(/\n?```\s*$/, '');
}

/**
 * 自 LLM 輸出文字中萃取完整的 JSON 根物件（容錯 Markdown code fence 或前後贅字）。
 */
export function parseJsonObjectFromLlmText(rawText: string): Record<string, unknown> | null {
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
      if (isRecord(parsed)) {
        return parsed;
      }
    } catch {
      // 嘗試下一個候選截斷區間
    }
  }
  return null;
}

export function extractValidatedTitle(rootValue: Record<string, unknown>): string | undefined {
  if (typeof rootValue.title !== 'string') return undefined;
  const parsedTitle = PageDocumentSchema.shape.title.safeParse(rootValue.title);
  return parsedTitle.success ? parsedTitle.data : undefined;
}

function normalizeComponentIssuePath(rawPath: string): string {
  return rawPath.replace(/^draftComponents(?=\.|$)/, 'components');
}

function resolveCandidateTitleForPageValidation(rawTitle: unknown): unknown {
  if (rawTitle === undefined) {
    return 'Generated Storefront Page';
  }
  return rawTitle;
}

/**
 * 透過 `PageDocumentSchema.safeParse()` 對完整生成結果執行確定性根契約校驗。
 */
export function validateGeneratedPageDocument(candidate: {
  readonly id?: string;
  readonly title?: unknown;
  readonly rawComponents: readonly unknown[];
}): PageValidationResult {
  if (!Array.isArray(candidate.rawComponents) || candidate.rawComponents.length === 0) {
    return {
      ok: false,
      issues: [
        {
          path: 'components',
          message: 'Expected at least 1 valid component inside components array',
          code: 'too_small',
        },
      ],
    };
  }

  const assembledDocument = {
    id: candidate.id ?? 'guardrail-draft-page',
    title: resolveCandidateTitleForPageValidation(candidate.title),
    status: 'draft' as const,
    updatedAt: new Date().toISOString(),
    draftComponents: candidate.rawComponents,
    publishedComponents: [],
  };

  const parsed = PageDocumentSchema.safeParse(assembledDocument);
  if (!parsed.success) {
    return {
      ok: false,
      issues: formatZodIssues(parsed.error).map((issue) => ({
        path: normalizeComponentIssuePath(issue.path),
        message: issue.message,
        code: issue.code,
      })),
    };
  }

  return {
    ok: true,
    title: candidate.title === undefined ? undefined : parsed.data.title,
    components: parsed.data.draftComponents,
  };
}

/**
 * 逐一過濾組件並驗證組件 ID 唯一性，再通過 `PageDocumentSchema.safeParse()` 二次把關（用於重試耗盡時的安全降級）。
 */
export function extractValidComponentSubset(candidate: {
  readonly id?: string;
  readonly title?: unknown;
  readonly rawComponents: readonly unknown[];
}): ValidSubsetResult {
  const validComponents: Component[] = [];
  const seenIds = new Set<string>();
  const issues: ValidationIssue[] = [];
  let droppedCount = 0;

  for (let index = 0; index < candidate.rawComponents.length; index += 1) {
    const rawItem = candidate.rawComponents[index];
    const parsedItem = ComponentSchema.safeParse(rawItem);
    if (!parsedItem.success) {
      droppedCount += 1;
      for (const issue of formatZodIssues(parsedItem.error)) {
        issues.push({
          path: `components.${index}.${issue.path}`,
          message: issue.message,
          code: issue.code,
        });
      }
      continue;
    }

    if (seenIds.has(parsedItem.data.id)) {
      droppedCount += 1;
      issues.push({
        path: `components.${index}.id`,
        message: `Duplicate component id "${parsedItem.data.id}" skipped`,
        code: 'custom',
      });
      continue;
    }

    seenIds.add(parsedItem.data.id);
    validComponents.push(parsedItem.data);
  }

  if (validComponents.length === 0) {
    return { validComponents: [], droppedCount, issues };
  }

  const pageCheck = validateGeneratedPageDocument({
    id: candidate.id,
    title: candidate.title,
    rawComponents: validComponents,
  });

  if (!pageCheck.ok) {
    // 若僅因 title 不合規導致 PageDocumentSchema 失敗，回退預設合法 title 再檢查組件陣列
    const componentsOnlyCheck = validateGeneratedPageDocument({
      id: candidate.id,
      title: undefined,
      rawComponents: validComponents,
    });
    if (!componentsOnlyCheck.ok) {
      return {
        validComponents: [],
        droppedCount: candidate.rawComponents.length,
        issues: [...issues, ...componentsOnlyCheck.issues],
      };
    }
    return {
      validComponents: componentsOnlyCheck.components,
      droppedCount,
      issues: [...issues, ...pageCheck.issues],
    };
  }

  return {
    validComponents: pageCheck.components,
    droppedCount,
    issues,
  };
}

export function buildGuardrailRepairPrompt(options: {
  readonly userPrompt: string;
  readonly brokenOutput: unknown;
  readonly issues: readonly ValidationIssue[];
  readonly attempt: number;
}): string {
  const issueLines = options.issues
    .slice(0, MAX_DIAGNOSTIC_ISSUES)
    .map((issue, idx) => `${idx + 1}. Path \`${issue.path}\`: ${issue.message}`)
    .join('\n');

  const serializedBroken = JSON.stringify(options.brokenOutput, null, 2);
  const clippedBroken =
    serializedBroken.length > MAX_BROKEN_JSON_CHARS
      ? `${serializedBroken.slice(0, MAX_BROKEN_JSON_CHARS)}\n... (truncated)`
      : serializedBroken;

  return [
    `Original user request: ${options.userPrompt}`,
    '',
    `Self-Correction Attempt #${options.attempt} of ${MAX_REPAIR_ATTEMPTS}:`,
    'Your previous JSON output failed deterministic Zod PageDocumentSchema validation with these exact errors:',
    issueLines,
    '',
    'Previous invalid JSON output:',
    clippedBroken,
    '',
    'Repair Instructions:',
    '1. Fix EVERY listed ZodError path while keeping all already-valid components and copy.',
    '2. Ensure every numeric field is a JSON number (never a string), every required field is present, every id is unique, and all URLs/dates/enums obey the Component Props Schemas.',
    '3. Return ONLY the complete repaired JSON object `{ "title": "...", "components": [...] }` with no markdown fences or extra text.',
  ].join('\n');
}

function createDefaultRepairExecutor(options: {
  readonly provider: OpenAIProvider;
  readonly model: string;
}): GuardrailRepairExecutor {
  return async ({ systemPrompt, repairPrompt, signal }) => {
    const repairSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(REPAIR_STEP_TIMEOUT_MS),
    ]);

    try {
      const result = await generateText({
        model: options.provider.chat(options.model),
        system: systemPrompt,
        prompt: repairPrompt,
        output: Output.json({
          name: 'RepairedStorefrontPage',
          description: 'Repaired e-commerce page JSON object satisfying all Zod schemas',
        }),
        temperature: 0.2,
        maxRetries: 1,
        abortSignal: repairSignal,
      });
      return result.text;
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) && typeof error.text === 'string') {
        return error.text;
      }
      throw error;
    }
  };
}

async function parseRepairResponse(rawText: string): Promise<{
  readonly title: unknown;
  readonly rawComponents: readonly unknown[];
  readonly brokenPayloadForNextAttempt: unknown;
} | null> {
  const directObject = parseJsonObjectFromLlmText(rawText);
  let rootObject = directObject;

  if (!rootObject) {
    const partial = await parsePartialJson(stripMarkdownJsonFence(rawText));
    if (
      (partial.state === 'successful-parse' || partial.state === 'repaired-parse') &&
      isRecord(partial.value)
    ) {
      rootObject = partial.value;
    }
  }

  if (!rootObject) {
    return null;
  }

  return {
    title: rootObject.title,
    rawComponents: Array.isArray(rootObject.components) ? rootObject.components : [],
    brokenPayloadForNextAttempt: rootObject,
  };
}

/**
 * 執行 Zod 寫入防線與最多 2 輪自動自愈修復循環，失敗耗盡後依安全降級規則過濾或攔截。
 */
export async function runSelfCorrectionLoop(options: {
  readonly provider?: OpenAIProvider;
  readonly model?: string;
  readonly userPrompt: string;
  readonly pageId?: string;
  readonly initialTitle?: unknown;
  readonly initialRawComponents: readonly unknown[];
  readonly initialRawText?: string;
  readonly assets: ResolvedStorefrontAssets;
  readonly signal: AbortSignal;
  readonly onRepairing?: (info: {
    readonly attempt: number;
    readonly maxAttempts: number;
    readonly issues: readonly ValidationIssue[];
  }) => void;
  readonly repairExecutor?: GuardrailRepairExecutor;
}): Promise<GuardrailLoopResult> {
  const initialValidation = validateGeneratedPageDocument({
    id: options.pageId,
    title: options.initialTitle,
    rawComponents: options.initialRawComponents,
  });

  if (initialValidation.ok) {
    return {
      ok: true,
      validationStatus: 'first_pass',
      repairAttempts: 0,
      title: initialValidation.title,
      components: initialValidation.components,
      droppedCount: 0,
      issues: [],
    };
  }

  const initialIssues = initialValidation.issues;
  const executor =
    options.repairExecutor ??
    (options.provider && options.model
      ? createDefaultRepairExecutor({ provider: options.provider, model: options.model })
      : null);

  let latestTitle: unknown = options.initialTitle;
  let latestRawComponents: readonly unknown[] = options.initialRawComponents;
  let currentBrokenOutput: unknown =
    options.initialRawComponents.length > 0 || options.initialTitle !== undefined
      ? {
          ...(options.initialTitle !== undefined ? { title: options.initialTitle } : {}),
          components: options.initialRawComponents,
        }
      : { rawText: options.initialRawText ?? '' };
  let currentIssues: readonly ValidationIssue[] = initialIssues;

  if (executor) {
    const systemPrompt = buildFullPageSystemPrompt(options.assets);

    for (let attempt = 1; attempt <= MAX_REPAIR_ATTEMPTS; attempt += 1) {
      if (options.signal.aborted) {
        return {
          ok: false,
          code: 'GUARDRAIL_VALIDATION_FAILED',
          message: 'Generation aborted during Zod self-correction.',
          repairAttempts: attempt - 1,
          issues: currentIssues,
        };
      }

      options.onRepairing?.({
        attempt,
        maxAttempts: MAX_REPAIR_ATTEMPTS,
        issues: currentIssues,
      });

      const repairPrompt = buildGuardrailRepairPrompt({
        userPrompt: options.userPrompt,
        brokenOutput: currentBrokenOutput,
        issues: currentIssues,
        attempt,
      });

      let rawRepairText: string;
      try {
        rawRepairText = await executor({
          systemPrompt,
          repairPrompt,
          signal: options.signal,
        });
      } catch (error) {
        if (options.signal.aborted) {
          return {
            ok: false,
            code: 'GUARDRAIL_VALIDATION_FAILED',
            message: 'Generation aborted during Zod self-correction.',
            repairAttempts: attempt,
            issues: currentIssues,
          };
        }
        currentIssues = [
          {
            path: '(repair)',
            message: error instanceof Error ? error.message : 'Repair LLM call failed',
            code: 'repair_error',
          },
          ...currentIssues,
        ];
        continue;
      }

      const parsedRepair = await parseRepairResponse(rawRepairText);
      if (!parsedRepair) {
        currentBrokenOutput = { rawText: rawRepairText.slice(0, MAX_BROKEN_JSON_CHARS) };
        currentIssues = [
          {
            path: '(root)',
            message: 'Repaired output was not a valid JSON object',
            code: 'invalid_json',
          },
        ];
        continue;
      }

      latestTitle = parsedRepair.title;
      latestRawComponents = parsedRepair.rawComponents;
      currentBrokenOutput = parsedRepair.brokenPayloadForNextAttempt;

      const repairValidation = validateGeneratedPageDocument({
        id: options.pageId,
        title: parsedRepair.title,
        rawComponents: parsedRepair.rawComponents,
      });

      if (repairValidation.ok) {
        return {
          ok: true,
          validationStatus: 'repaired',
          repairAttempts: attempt,
          title: repairValidation.title,
          components: repairValidation.components,
          droppedCount: 0,
          issues: [],
          repairedFromIssues: initialIssues,
        };
      }

      currentIssues = repairValidation.issues;
    }
  }

  // 2 次自愈重試後仍失敗：執行選項 A（局部安全降級保留合法區塊；若無任何合法區塊則全面攔截）
  const subset = extractValidComponentSubset({
    id: options.pageId,
    title: latestTitle,
    rawComponents: latestRawComponents,
  });

  if (subset.validComponents.length > 0) {
    const safeTitle =
      typeof latestTitle === 'string' &&
      PageDocumentSchema.shape.title.safeParse(latestTitle).success
        ? latestTitle.trim()
        : undefined;

    return {
      ok: true,
      validationStatus: 'partial_fallback',
      repairAttempts: executor ? MAX_REPAIR_ATTEMPTS : 0,
      title: safeTitle,
      components: subset.validComponents,
      droppedCount: subset.droppedCount,
      issues: subset.issues.length > 0 ? subset.issues : currentIssues,
      repairedFromIssues: initialIssues,
    };
  }

  return {
    ok: false,
    code: 'GUARDRAIL_VALIDATION_FAILED',
    message:
      '經 2 次自動自愈修復仍未通過 Zod 協議校驗，已安全攔截本次異常輸出，請微調需求重試。',
    repairAttempts: executor ? MAX_REPAIR_ATTEMPTS : 0,
    issues: currentIssues,
  };
}
