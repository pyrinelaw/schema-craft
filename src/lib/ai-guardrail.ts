import type { OpenAIProvider } from '@ai-sdk/openai';
import {
  generateText,
  type LanguageModelUsage,
  NoObjectGeneratedError,
  Output,
  parsePartialJson,
} from 'ai';
import {
  applyValidatedPatch,
  formatZodIssues,
  JsonPatchArraySchema,
  type JsonPatchOperation,
  type ValidationIssue,
} from '@/lib/patch';
import {
  buildComponentPatchSystemPrompt,
  buildFullPageSystemPrompt,
  GENERATED_LIST_ARRAY_FIELDS,
  MIN_GENERATED_LIST_ITEMS,
  MIN_GENERATED_PAGE_COMPONENTS,
} from '@/lib/prompts';
import type { ResolvedStorefrontAssets } from '@/lib/unsplash';
import type {
  GuardrailValidationStatus,
  TokenUsage,
} from '@/schemas/generate';
import { CategoryIconSchema } from '@/schemas/components/category-nav';
import { FeatureHighlightIconSchema } from '@/schemas/components/feature-highlights';
import { DEFAULT_ENDS_AT } from '@/schemas/components/shared';
import {
  ComponentSchema,
  PageDocumentSchema,
  type Component,
  type PageDocument,
} from '@/schemas/page';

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
const REPAIR_STEP_TIMEOUT_MS = 35_000;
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

export type GuardrailRepairOutput =
  | string
  | {
      readonly text: string;
      readonly usage?: TokenUsage;
    };

export type GuardrailRepairExecutor = (options: {
  readonly systemPrompt: string;
  readonly repairPrompt: string;
  readonly signal: AbortSignal;
}) => Promise<GuardrailRepairOutput>;

export type GuardrailLoopSuccess = {
  readonly ok: true;
  readonly validationStatus: GuardrailValidationStatus;
  readonly repairAttempts: number;
  readonly title: string | undefined;
  readonly components: Component[];
  readonly droppedCount: number;
  readonly issues: readonly ValidationIssue[];
  readonly repairedFromIssues?: readonly ValidationIssue[];
  readonly usage?: TokenUsage;
};

export type GuardrailLoopFailure = {
  readonly ok: false;
  readonly code: 'GUARDRAIL_VALIDATION_FAILED';
  readonly message: string;
  readonly repairAttempts: number;
  readonly issues: readonly ValidationIssue[];
  readonly usage?: TokenUsage;
};

export type GuardrailLoopResult = GuardrailLoopSuccess | GuardrailLoopFailure;

export function normalizeTokenUsage(
  rawUsage?: LanguageModelUsage | TokenUsage | null,
): TokenUsage | undefined {
  if (!rawUsage) return undefined;
  const inputTokens =
    typeof rawUsage.inputTokens === 'number' && Number.isFinite(rawUsage.inputTokens)
      ? Math.max(0, Math.round(rawUsage.inputTokens))
      : 0;
  const outputTokens =
    typeof rawUsage.outputTokens === 'number' && Number.isFinite(rawUsage.outputTokens)
      ? Math.max(0, Math.round(rawUsage.outputTokens))
      : 0;
  const totalTokens =
    typeof rawUsage.totalTokens === 'number' && Number.isFinite(rawUsage.totalTokens)
      ? Math.max(0, Math.round(rawUsage.totalTokens))
      : inputTokens + outputTokens;

  if (inputTokens === 0 && outputTokens === 0 && totalTokens === 0) {
    return undefined;
  }

  return { inputTokens, outputTokens, totalTokens };
}

export function sumTokenUsages(
  ...usages: ReadonlyArray<TokenUsage | undefined>
): TokenUsage | undefined {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let hasAny = false;

  for (const usage of usages) {
    if (!usage) continue;
    hasAny = true;
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    totalTokens += usage.totalTokens;
  }

  return hasAny ? { inputTokens, outputTokens, totalTokens } : undefined;
}

function normalizeRepairOutput(output: GuardrailRepairOutput): {
  readonly text: string;
  readonly usage?: TokenUsage;
} {
  return typeof output === 'string' ? { text: output } : output;
}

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

function getListFieldForComponentType(type: string): string | undefined {
  return Object.entries(GENERATED_LIST_ARRAY_FIELDS).find(([key]) => key === type)?.[1];
}

function collectPageRichnessIssues(
  rawComponents: readonly unknown[],
  existingIssuePaths: ReadonlySet<string>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (
    rawComponents.length < MIN_GENERATED_PAGE_COMPONENTS &&
    !existingIssuePaths.has('components')
  ) {
    issues.push({
      path: 'components',
      message: `Expected at least ${MIN_GENERATED_PAGE_COMPONENTS} distinct components for a complete page (got ${rawComponents.length})`,
      code: 'too_small',
    });
  }

  rawComponents.forEach((rawComponent, index) => {
    if (!isRecord(rawComponent) || typeof rawComponent.type !== 'string') return;
    const listField = getListFieldForComponentType(rawComponent.type);
    if (!listField) return;

    const listPath = `components.${index}.props.${listField}`;
    if (existingIssuePaths.has(listPath)) return;

    const props = isRecord(rawComponent.props) ? rawComponent.props : null;
    const rawList = props ? props[listField] : undefined;
    const itemCount = Array.isArray(rawList) ? rawList.length : 0;

    if (itemCount < MIN_GENERATED_LIST_ITEMS) {
      issues.push({
        path: listPath,
        message: `${rawComponent.type}.props.${listField} must contain at least ${MIN_GENERATED_LIST_ITEMS} distinct items (got ${itemCount})`,
        code: 'too_small',
      });
    }
  });

  return issues;
}

/**
 * 透過 `PageDocumentSchema.safeParse()` 對完整生成結果執行確定性根契約校驗；
 * 整頁 AI 生成預設亦強制檢驗至少 4 個組件與列表組件至少 4 筆項目，未達標時觸發自愈修復補齊。
 */
export function validateGeneratedPageDocument(candidate: {
  readonly id?: string;
  readonly title?: unknown;
  readonly rawComponents: readonly unknown[];
  readonly enforceRichness?: boolean;
}): PageValidationResult {
  if (!Array.isArray(candidate.rawComponents) || candidate.rawComponents.length === 0) {
    return {
      ok: false,
      issues: [
        {
          path: 'components',
          message: `Expected at least ${MIN_GENERATED_PAGE_COMPONENTS} valid components inside components array`,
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
  const schemaIssues: ValidationIssue[] = parsed.success
    ? []
    : formatZodIssues(parsed.error).map((issue) => ({
        path: normalizeComponentIssuePath(issue.path),
        message: issue.message,
        code: issue.code,
      }));

  const enforceRichness = candidate.enforceRichness ?? true;
  const richnessIssues = enforceRichness
    ? collectPageRichnessIssues(
        parsed.success ? parsed.data.draftComponents : candidate.rawComponents,
        new Set(schemaIssues.map((issue) => issue.path)),
      )
    : [];

  const combinedIssues = [...schemaIssues, ...richnessIssues];
  if (combinedIssues.length > 0 || !parsed.success) {
    return {
      ok: false,
      issues: combinedIssues,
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
    enforceRichness: false,
  });

  if (!pageCheck.ok) {
    // 若僅因 title 不合規導致 PageDocumentSchema 失敗，回退預設合法 title 再檢查組件陣列
    const componentsOnlyCheck = validateGeneratedPageDocument({
      id: candidate.id,
      title: undefined,
      rawComponents: validComponents,
      enforceRichness: false,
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

function buildTargetedRepairHints(issues: readonly ValidationIssue[]): string[] {
  const hints: string[] = [];
  const issuePaths = issues.map((issue) => issue.path.toLowerCase());
  const issueMessages = issues.map((issue) => issue.message.toLowerCase());

  if (issues.some((issue) => issue.path === 'components' || issue.code === 'too_small')) {
    hints.push(
      `If components were missing or truncated, keep valid existing components and expand cleanly in ONE step to ${MIN_GENERATED_PAGE_COMPONENTS}–5 distinct components matching the user request, with >= ${MIN_GENERATED_LIST_ITEMS} distinct items in every list component array.`,
    );
  }
  if (
    issuePaths.some((path) => path.includes('icon')) ||
    issueMessages.some((msg) => msg.includes('expected one of') || msg.includes('invalid option'))
  ) {
    hints.push(
      `Use ONLY valid icons: CategoryNav.icon=[${CategoryIconSchema.options.join(', ')}]; FeatureHighlights.icon=[${FeatureHighlightIconSchema.options.join(', ')}].`,
    );
  }
  if (issuePaths.some((path) => path.includes('href') || path.includes('imageurl'))) {
    hints.push(
      'Links (`ctaHref`, `href`, etc.) must be ASCII `#anchor` (`/^#[a-zA-Z0-9_-]*$/`), `/path`, or `https://...`; `imageUrl` must use candidate `http(s)://` URLs.',
    );
  }
  if (issuePaths.some((path) => path.includes('code'))) {
    hints.push('Coupon `code` MUST be 2-20 uppercase ASCII chars matching /^[A-Z0-9_-]+$/.');
  }
  if (issuePaths.some((path) => path.includes('endsat'))) {
    hints.push(`\`endsAt\` MUST be valid ISO 8601 datetime with timezone (e.g. "${DEFAULT_ENDS_AT}").`);
  }

  return hints;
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

  const targetedHints = buildTargetedRepairHints(options.issues);

  return [
    `Original user request: ${options.userPrompt}`,
    '',
    `Self-Correction Attempt #${options.attempt} of ${MAX_REPAIR_ATTEMPTS}:`,
    'Your previous JSON output failed deterministic Zod PageDocumentSchema validation with these exact errors:',
    issueLines,
    ...(targetedHints.length > 0 ? ['', 'Targeted Fix Guidance:', ...targetedHints.map((h) => `- ${h}`)] : []),
    '',
    'Previous invalid JSON output:',
    clippedBroken,
    '',
    'Repair Instructions:',
    '1. Fix EVERY listed ZodError path in a SINGLE pass without introducing new schema errors.',
    `2. Ensure \`components\` contains ${MIN_GENERATED_PAGE_COMPONENTS}–5 distinct components and every list array (\`items\`, \`coupons\`, \`products\`, \`categories\`) has at least ${MIN_GENERATED_LIST_ITEMS} distinct items with unique ids.`,
    '3. Ensure every numeric field is a JSON number (never a string), every required field is present, every id is unique, and all URLs/dates/enums obey the Component Props Schemas.',
    '4. Return ONLY the complete repaired JSON object `{ "title": "...", "components": [...] }` with no markdown fences or extra text.',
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
      return {
        text: result.text,
        usage: normalizeTokenUsage(result.usage),
      };
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) && typeof error.text === 'string') {
        return {
          text: error.text,
          usage: normalizeTokenUsage(error.usage),
        };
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
  readonly initialUsage?: TokenUsage;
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
      ...(options.initialUsage ? { usage: options.initialUsage } : {}),
    };
  }

  let totalUsage = options.initialUsage;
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
          ...(totalUsage ? { usage: totalUsage } : {}),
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
        const repairResponse = normalizeRepairOutput(
          await executor({
            systemPrompt,
            repairPrompt,
            signal: options.signal,
          }),
        );
        rawRepairText = repairResponse.text;
        totalUsage = sumTokenUsages(totalUsage, repairResponse.usage);
      } catch (error) {
        if (options.signal.aborted) {
          return {
            ok: false,
            code: 'GUARDRAIL_VALIDATION_FAILED',
            message: 'Generation aborted during Zod self-correction.',
            repairAttempts: attempt,
            issues: currentIssues,
            ...(totalUsage ? { usage: totalUsage } : {}),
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
          ...(totalUsage ? { usage: totalUsage } : {}),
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
      ...(totalUsage ? { usage: totalUsage } : {}),
    };
  }

  return {
    ok: false,
    code: 'GUARDRAIL_VALIDATION_FAILED',
    message:
      '經 2 次自動自愈修復仍未通過 Zod 協議校驗，已安全攔截本次異常輸出，請微調需求重試。',
    repairAttempts: executor ? MAX_REPAIR_ATTEMPTS : 0,
    issues: currentIssues,
    ...(totalUsage ? { usage: totalUsage } : {}),
  };
}

// ─── 單組件靶向 JSON Patch 寫入防線與自愈修復 ────────────────

export type ScopedPatchValidationResult =
  | { readonly ok: true; readonly patch: JsonPatchOperation[] }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export type ComponentPatchGuardrailResult =
  | {
      readonly ok: true;
      readonly patch: JsonPatchOperation[];
      readonly repairAttempts: number;
      readonly repairedFromIssues?: readonly ValidationIssue[];
      readonly usage?: TokenUsage;
    }
  | {
      readonly ok: false;
      readonly code: 'GUARDRAIL_PATCH_FAILED';
      readonly message: string;
      readonly repairAttempts: number;
      readonly issues: readonly ValidationIssue[];
      readonly usage?: TokenUsage;
    };

function isPathWithinComponentProps(pointer: string, targetIndex: number): boolean {
  const propsPrefix = `/draftComponents/${targetIndex}/props`;
  return pointer === propsPrefix || pointer.startsWith(`${propsPrefix}/`);
}

function buildIsolatedPatchSandboxDocument(
  targetIndex: number,
  targetComponent: Component,
): PageDocument {
  const draftComponents: Component[] = [];
  for (let i = 0; i < targetIndex; i += 1) {
    let spacerId = `__patch_slot_${i}`;
    while (spacerId === targetComponent.id) {
      spacerId = `${spacerId}_x`;
    }
    draftComponents.push({
      id: spacerId,
      type: 'RichText',
      props: {
        eyebrow: '',
        title: 'Placeholder',
        body: '',
        textAlign: 'center',
        primaryCtaText: '',
        primaryCtaHref: '#',
        secondaryCtaText: '',
        secondaryCtaHref: '#',
      },
    });
  }
  draftComponents.push(targetComponent);

  return {
    id: 'component-patch-sandbox',
    title: 'Component Patch Sandbox',
    status: 'draft',
    updatedAt: new Date().toISOString(),
    draftComponents,
    publishedComponents: [],
  };
}

/**
 * 校驗單組件 RFC 6902 Patch：
 * 1. 補丁格式必須通過 `JsonPatchArraySchema` 且至少包含 1 筆操作
 * 2. 所有 `path` / `from` 必須嚴格落在 `/draftComponents/<targetIndex>/props` 內，禁止越權改寫兄弟組件或 `id`/`type`
 * 3. 在隔離沙盒文檔上通過 `applyValidatedPatch()` 試算，確保補丁應用後 100% 符合 `PageDocumentSchema`
 */
export function validateScopedComponentPatch(options: {
  readonly targetIndex: number;
  readonly targetComponent: Component;
  readonly rawPatch: unknown;
}): ScopedPatchValidationResult {
  const parsedPatch = JsonPatchArraySchema.safeParse(options.rawPatch);
  if (!parsedPatch.success) {
    return {
      ok: false,
      issues: formatZodIssues(parsedPatch.error),
    };
  }

  if (parsedPatch.data.length === 0) {
    return {
      ok: false,
      issues: [
        {
          path: 'patch',
          message: 'Patch array must contain at least 1 RFC 6902 operation',
          code: 'too_small',
        },
      ],
    };
  }

  const scopeIssues: ValidationIssue[] = [];
  parsedPatch.data.forEach((operation, index) => {
    if (!isPathWithinComponentProps(operation.path, options.targetIndex)) {
      scopeIssues.push({
        path: `patch.${index}.path`,
        message: `Path "${operation.path}" must stay inside "/draftComponents/${options.targetIndex}/props"`,
        code: 'custom',
      });
    }
    if (
      (operation.op === 'move' || operation.op === 'copy') &&
      !isPathWithinComponentProps(operation.from, options.targetIndex)
    ) {
      scopeIssues.push({
        path: `patch.${index}.from`,
        message: `Source path "${operation.from}" must stay inside "/draftComponents/${options.targetIndex}/props"`,
        code: 'custom',
      });
    }
  });

  if (scopeIssues.length > 0) {
    return { ok: false, issues: scopeIssues };
  }

  const sandboxDoc = buildIsolatedPatchSandboxDocument(
    options.targetIndex,
    options.targetComponent,
  );
  const dryRun = applyValidatedPatch(sandboxDoc, parsedPatch.data);
  if (!dryRun.ok) {
    return { ok: false, issues: dryRun.issues };
  }

  const patchedComponent = dryRun.document.draftComponents[options.targetIndex];
  if (
    dryRun.document.draftComponents.length !== sandboxDoc.draftComponents.length ||
    !patchedComponent ||
    patchedComponent.id !== options.targetComponent.id ||
    patchedComponent.type !== options.targetComponent.type
  ) {
    return {
      ok: false,
      issues: [
        {
          path: 'patch',
          message: 'Patch altered protected component structure, id, or type',
          code: 'custom',
        },
      ],
    };
  }

  return { ok: true, patch: parsedPatch.data };
}

export function extractPatchPayloadFromLlmText(rawText: string): {
  readonly rawPatch: unknown;
  readonly rawContainer: unknown;
} {
  const cleaned = stripMarkdownJsonFence(rawText).trim();
  const rootObj = parseJsonObjectFromLlmText(cleaned);
  if (rootObj) {
    return {
      rawPatch: 'patch' in rootObj ? rootObj.patch : rootObj,
      rawContainer: rootObj,
    };
  }

  try {
    const direct: unknown = JSON.parse(cleaned);
    return { rawPatch: direct, rawContainer: direct };
  } catch {
    return { rawPatch: null, rawContainer: { rawText: cleaned.slice(0, MAX_BROKEN_JSON_CHARS) } };
  }
}

function buildComponentPatchRepairPrompt(options: {
  readonly userPrompt: string;
  readonly targetIndex: number;
  readonly targetComponent: Component;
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
    `Modification Request: ${options.userPrompt}`,
    `Target Component at /draftComponents/${options.targetIndex}:`,
    JSON.stringify(options.targetComponent, null, 2),
    '',
    `Patch Self-Correction Attempt #${options.attempt} of ${MAX_REPAIR_ATTEMPTS}:`,
    'Your previous RFC 6902 patch failed Zod / sandbox validation with these exact errors:',
    issueLines,
    '',
    'Previous invalid patch JSON:',
    clippedBroken,
    '',
    'Repair Instructions:',
    `1. Ensure EVERY operation \`path\` (and \`from\` if move/copy) starts with "/draftComponents/${options.targetIndex}/props".`,
    '2. Ensure numeric fields use JSON numbers, array indices are valid, and all field constraints pass.',
    '3. Return ONLY `{ "patch": [ ... ] }` with valid RFC 6902 operations.',
  ].join('\n');
}

export async function runComponentPatchSelfCorrectionLoop(options: {
  readonly provider?: OpenAIProvider;
  readonly model?: string;
  readonly userPrompt: string;
  readonly targetIndex: number;
  readonly targetComponent: Component;
  readonly initialRawPatch: unknown;
  readonly initialBrokenContainer?: unknown;
  readonly initialUsage?: TokenUsage;
  readonly assets?: ResolvedStorefrontAssets;
  readonly signal: AbortSignal;
  readonly patchRepairExecutor?: GuardrailRepairExecutor;
}): Promise<ComponentPatchGuardrailResult> {
  const initialValidation = validateScopedComponentPatch({
    targetIndex: options.targetIndex,
    targetComponent: options.targetComponent,
    rawPatch: options.initialRawPatch,
  });

  if (initialValidation.ok) {
    return {
      ok: true,
      patch: initialValidation.patch,
      repairAttempts: 0,
      ...(options.initialUsage ? { usage: options.initialUsage } : {}),
    };
  }

  let totalUsage = options.initialUsage;
  const initialIssues = initialValidation.issues;
  const executor =
    options.patchRepairExecutor ??
    (options.provider && options.model
      ? createDefaultRepairExecutor({ provider: options.provider, model: options.model })
      : null);

  let currentBroken: unknown =
    options.initialBrokenContainer ?? { patch: options.initialRawPatch };
  let currentIssues = initialIssues;

  if (executor) {
    const systemPrompt = buildComponentPatchSystemPrompt({
      componentType: options.targetComponent.type,
      targetIndex: options.targetIndex,
      assets: options.assets,
    });

    for (let attempt = 1; attempt <= MAX_REPAIR_ATTEMPTS; attempt += 1) {
      if (options.signal.aborted) {
        return {
          ok: false,
          code: 'GUARDRAIL_PATCH_FAILED',
          message: 'Component patch generation aborted.',
          repairAttempts: attempt - 1,
          issues: currentIssues,
          ...(totalUsage ? { usage: totalUsage } : {}),
        };
      }

      const repairPrompt = buildComponentPatchRepairPrompt({
        userPrompt: options.userPrompt,
        targetIndex: options.targetIndex,
        targetComponent: options.targetComponent,
        brokenOutput: currentBroken,
        issues: currentIssues,
        attempt,
      });

      let rawRepairText: string;
      try {
        const repairResponse = normalizeRepairOutput(
          await executor({
            systemPrompt,
            repairPrompt,
            signal: options.signal,
          }),
        );
        rawRepairText = repairResponse.text;
        totalUsage = sumTokenUsages(totalUsage, repairResponse.usage);
      } catch (error) {
        if (options.signal.aborted) {
          return {
            ok: false,
            code: 'GUARDRAIL_PATCH_FAILED',
            message: 'Component patch generation aborted.',
            repairAttempts: attempt,
            issues: currentIssues,
            ...(totalUsage ? { usage: totalUsage } : {}),
          };
        }
        currentIssues = [
          {
            path: '(repair)',
            message: error instanceof Error ? error.message : 'Patch repair request failed',
            code: 'repair_error',
          },
          ...currentIssues,
        ];
        continue;
      }

      const extracted = extractPatchPayloadFromLlmText(rawRepairText);
      currentBroken = extracted.rawContainer;

      const repairValidation = validateScopedComponentPatch({
        targetIndex: options.targetIndex,
        targetComponent: options.targetComponent,
        rawPatch: extracted.rawPatch,
      });

      if (repairValidation.ok) {
        return {
          ok: true,
          patch: repairValidation.patch,
          repairAttempts: attempt,
          repairedFromIssues: initialIssues,
          ...(totalUsage ? { usage: totalUsage } : {}),
        };
      }

      currentIssues = repairValidation.issues;
    }
  }

  return {
    ok: false,
    code: 'GUARDRAIL_PATCH_FAILED',
    message:
      '經 2 次自愈修復後單組件 JSON Patch 仍未通過沙盒校驗，已安全攔截（原組件未變動）。',
    repairAttempts: executor ? MAX_REPAIR_ATTEMPTS : 0,
    issues: currentIssues,
    ...(totalUsage ? { usage: totalUsage } : {}),
  };
}
