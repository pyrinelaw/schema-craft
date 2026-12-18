import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { validateScopedComponentPatch } from '@/lib/ai-guardrail';
import { applyValidatedPatch, type ValidationIssue } from '@/lib/patch';
import {
  GenerateComponentPatchResponseSchema,
  GenerateStreamEventSchema,
  type TokenUsage,
} from '@/schemas/generate';
import {
  ComponentSchema,
  PageDocumentSchema,
  type Component,
  type PageDocument,
} from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * SchemaCraft Automated Eval Runner (`npx tsx evals/run-eval.ts`)
 * ─────────────────────────────────────────────────────────────
 * 執行 12 條涵蓋大促生成、模糊指令、超長文案、髒數據誘導與單組件局部 Patch 的基準測試，
 * 統計 First-Pass Rate、自愈後最終通過率、平均首字延遲（TTFT）與 Token 消耗並輸出 `evals/report.md`。
 */

const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_DATASET_PATH = path.resolve(process.cwd(), 'evals/dataset.json');
const DEFAULT_REPORT_PATH = path.resolve(process.cwd(), 'evals/report.md');
const REQUEST_TIMEOUT_MS = 95_000;

const EvalCategorySchema = z.enum([
  'promo',
  'vague',
  'long_copy',
  'dirty_induction',
  'patch',
]);
type EvalCategory = z.infer<typeof EvalCategorySchema>;

const CATEGORY_LABELS: Record<EvalCategory, string> = {
  promo: '典型大促生成',
  vague: '模糊指令',
  long_copy: '超長文案邊界',
  dirty_induction: '髒型別／缺失誘導',
  patch: '單組件局部 Patch',
};

const PageEvalCaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: EvalCategorySchema,
  mode: z.literal('page'),
  description: z.string().min(1),
  prompt: z.string().min(2),
  minComponents: z.number().int().min(1).default(1),
});

const PatchEvalCaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: EvalCategorySchema,
  mode: z.literal('patch'),
  description: z.string().min(1),
  prompt: z.string().min(2),
  targetIndex: z.number().int().nonnegative().max(29),
  component: ComponentSchema,
});

const EvalCaseSchema = z.discriminatedUnion('mode', [
  PageEvalCaseSchema,
  PatchEvalCaseSchema,
]);
const EvalDatasetSchema = z.array(EvalCaseSchema).min(1);

type PageEvalCase = z.infer<typeof PageEvalCaseSchema>;
type PatchEvalCase = z.infer<typeof PatchEvalCaseSchema>;
type EvalCase = z.infer<typeof EvalCaseSchema>;

type EvalCaseResult = {
  readonly id: string;
  readonly name: string;
  readonly category: EvalCategory;
  readonly mode: 'page' | 'patch';
  readonly model: string;
  readonly firstPass: boolean;
  readonly finalPass: boolean;
  readonly validationOutcome:
    | 'first_pass'
    | 'repaired'
    | 'partial_fallback'
    | 'failed';
  readonly repairAttempts: number;
  readonly droppedCount: number;
  readonly blockCount: number;
  readonly ttftMs: number | null;
  readonly latencyMs: number;
  readonly usage?: TokenUsage;
  readonly detail: string;
  readonly repairedFromIssues?: readonly ValidationIssue[];
  readonly failureIssues?: readonly ValidationIssue[];
};

type CliOptions = {
  readonly baseUrl: string;
  readonly onlyId?: string;
  readonly outPath: string;
  readonly writeReport: boolean;
};

function parseCliArgs(argv: readonly string[]): CliOptions {
  let baseUrl = process.env.EVAL_BASE_URL ?? DEFAULT_BASE_URL;
  let onlyId: string | undefined;
  let outPath = DEFAULT_REPORT_PATH;
  let explicitOut = false;
  let skipReport = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--base-url' && argv[i + 1]) {
      baseUrl = argv[i + 1].replace(/\/+$/, '');
      i += 1;
    } else if (token === '--only' && argv[i + 1]) {
      onlyId = argv[i + 1];
      i += 1;
    } else if (token === '--out' && argv[i + 1]) {
      outPath = path.resolve(process.cwd(), argv[i + 1]);
      explicitOut = true;
      i += 1;
    } else if (token === '--skip-report') {
      skipReport = true;
    }
  }

  return {
    baseUrl,
    onlyId,
    outPath,
    writeReport: !skipReport && (!onlyId || explicitOut),
  };
}

function loadEnvLocalIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  try {
    process.loadEnvFile(envPath);
  } catch {
    // 忽略 .env 解析失敗，依賴既有環境變數
  }
}

async function ensureServerHealthy(baseUrl: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${baseUrl}/api/pages`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${baseUrl}/api/pages`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot reach SchemaCraft server at ${baseUrl} (${message}). Please start the app first (e.g. "yarn dev" or "yarn start").`,
    );
  } finally {
    clearTimeout(timer);
  }
}

function buildSandboxDocumentForTarget(
  targetIndex: number,
  component: Component,
): PageDocument {
  const draftComponents: Component[] = [];
  for (let i = 0; i < targetIndex; i += 1) {
    let spacerId = `cmp_spacer_${i}`;
    while (spacerId === component.id) {
      spacerId = `${spacerId}_x`;
    }
    draftComponents.push({
      id: spacerId,
      type: 'RichText',
      props: {
        eyebrow: '',
        title: `Spacer ${i}`,
        body: '',
        textAlign: 'center',
        primaryCtaText: '',
        primaryCtaHref: '#',
        secondaryCtaText: '',
        secondaryCtaHref: '#',
      },
    });
  }
  draftComponents.push(component);
  draftComponents.push({
    id: `${component.id}_tail`,
    type: 'RichText',
    props: {
      eyebrow: '',
      title: 'Tail Spacer',
      body: '',
      textAlign: 'center',
      primaryCtaText: '',
      primaryCtaHref: '#',
      secondaryCtaText: '',
      secondaryCtaHref: '#',
    },
  });

  return {
    id: 'eval-patch-doc',
    title: 'Eval Patch Document',
    status: 'draft',
    updatedAt: new Date().toISOString(),
    draftComponents,
    publishedComponents: [],
  };
}

async function runPageEvalCase(
  baseUrl: string,
  testCase: PageEvalCase,
): Promise<EvalCaseResult> {
  const startedAt = Date.now();
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: testCase.prompt,
      pageId: 'eval-benchmark-page',
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok || !response.body) {
    const rawError = await response.text().catch(() => '');
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'page',
      model: 'unknown',
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: 0,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: Date.now() - startedAt,
      detail: `HTTP ${response.status}: ${rawError.slice(0, 180)}`,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let model = 'unknown';
  let repairObserved = 0;

  let doneEvent: Extract<
    z.infer<typeof GenerateStreamEventSchema>,
    { type: 'done' }
  > | null = null;
  let errorEvent: Extract<
    z.infer<typeof GenerateStreamEventSchema>,
    { type: 'error' }
  > | null = null;

  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      return;
    }
    const parsed = GenerateStreamEventSchema.safeParse(json);
    if (!parsed.success) return;

    const evt = parsed.data;
    if (evt.type === 'start') {
      model = evt.model;
    } else if (evt.type === 'repairing') {
      repairObserved = Math.max(repairObserved, evt.attempt);
    } else if (evt.type === 'done') {
      doneEvent = evt;
    } else if (evt.type === 'error') {
      errorEvent = evt;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        consumeLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf('\n');
      }
    }
    if (done) {
      if (buffer.trim()) consumeLine(buffer);
      break;
    }
  }

  if (errorEvent) {
    const errEvt: Extract<
      z.infer<typeof GenerateStreamEventSchema>,
      { type: 'error' }
    > = errorEvent;
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'page',
      model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: repairObserved,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: Date.now() - startedAt,
      detail: `${errEvt.code ?? 'ERROR'}: ${errEvt.message}`,
      failureIssues: errEvt.issues,
    };
  }

  if (!doneEvent) {
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'page',
      model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: repairObserved,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: Date.now() - startedAt,
      detail: 'Stream ended without emitting a terminal done event',
    };
  }

  const finalDone: Extract<
    z.infer<typeof GenerateStreamEventSchema>,
    { type: 'done' }
  > = doneEvent;

  // 獨立校驗生成頁文檔與最低組件數量
  const docCheck = PageDocumentSchema.safeParse({
    id: 'eval-benchmark-page',
    title: finalDone.title ?? 'Eval Page',
    status: 'draft',
    updatedAt: new Date().toISOString(),
    draftComponents: finalDone.components,
    publishedComponents: [],
  });

  if (!docCheck.success || finalDone.components.length < testCase.minComponents) {
    const issueMsg = !docCheck.success
      ? docCheck.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')
      : '';
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'page',
      model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: finalDone.repairAttempts,
      droppedCount: finalDone.droppedCount,
      blockCount: finalDone.components.length,
      ttftMs: finalDone.ttftMs,
      latencyMs: finalDone.latencyMs,
      usage: finalDone.usage,
      detail: !docCheck.success
        ? `PageDocumentSchema check failed: ${issueMsg}`
        : `Generated ${finalDone.components.length} components, expected >= ${testCase.minComponents}`,
    };
  }

  const isFirstPass = finalDone.validationStatus === 'first_pass';
  const isStrictFinalPass =
    finalDone.validationStatus === 'first_pass' ||
    finalDone.validationStatus === 'repaired';

  return {
    id: testCase.id,
    name: testCase.name,
    category: testCase.category,
    mode: 'page',
    model,
    firstPass: isFirstPass,
    finalPass: isStrictFinalPass,
    validationOutcome: finalDone.validationStatus,
    repairAttempts: finalDone.repairAttempts,
    droppedCount: finalDone.droppedCount,
    blockCount: finalDone.components.length,
    ttftMs: finalDone.ttftMs,
    latencyMs: finalDone.latencyMs,
    usage: finalDone.usage,
    repairedFromIssues: finalDone.repairedFromIssues,
    failureIssues:
      finalDone.validationStatus === 'partial_fallback'
        ? finalDone.issues
        : undefined,
    detail:
      finalDone.validationStatus === 'partial_fallback'
        ? `Partial fallback (${finalDone.droppedCount} dropped, ${finalDone.validCount} kept)`
        : `${finalDone.components.length} blocks (${finalDone.components.map((c) => c.type).join(', ')})`,
  };
}

async function runPatchEvalCase(
  baseUrl: string,
  testCase: PatchEvalCase,
): Promise<EvalCaseResult> {
  const startedAt = Date.now();
  const response = await fetch(`${baseUrl}/api/generate/patch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: testCase.prompt,
      targetIndex: testCase.targetIndex,
      component: testCase.component,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const rawBody: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const errorMsg =
      rawBody &&
      typeof rawBody === 'object' &&
      'error' in rawBody &&
      typeof rawBody.error === 'string'
        ? rawBody.error
        : `HTTP ${response.status}`;

    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'patch',
      model: 'unknown',
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: 0,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: Date.now() - startedAt,
      detail: errorMsg,
    };
  }

  const parsedResponse = GenerateComponentPatchResponseSchema.safeParse(rawBody);
  if (!parsedResponse.success) {
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'patch',
      model: 'unknown',
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: 0,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: Date.now() - startedAt,
      detail: 'Patch API response failed GenerateComponentPatchResponseSchema',
    };
  }

  const payload = parsedResponse.data;
  const scopeCheck = validateScopedComponentPatch({
    targetIndex: testCase.targetIndex,
    targetComponent: testCase.component,
    rawPatch: payload.patch,
  });

  if (!scopeCheck.ok) {
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'patch',
      model: payload.model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: payload.repairAttempts,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: payload.latencyMs,
      usage: payload.usage,
      detail: scopeCheck.issues[0]?.message ?? 'Scoped patch check failed',
      failureIssues: scopeCheck.issues,
    };
  }

  const doc = buildSandboxDocumentForTarget(
    testCase.targetIndex,
    testCase.component,
  );
  const applied = applyValidatedPatch(doc, scopeCheck.patch);
  if (!applied.ok) {
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'patch',
      model: payload.model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: payload.repairAttempts,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: payload.latencyMs,
      usage: payload.usage,
      detail: applied.issues[0]?.message ?? 'applyValidatedPatch failed',
      failureIssues: applied.issues,
    };
  }

  const siblingsUntouched = applied.document.draftComponents.every((comp, idx) =>
    idx === testCase.targetIndex
      ? comp.id === testCase.component.id && comp.type === testCase.component.type
      : JSON.stringify(comp) === JSON.stringify(doc.draftComponents[idx]),
  );

  if (!siblingsUntouched) {
    return {
      id: testCase.id,
      name: testCase.name,
      category: testCase.category,
      mode: 'patch',
      model: payload.model,
      firstPass: false,
      finalPass: false,
      validationOutcome: 'failed',
      repairAttempts: payload.repairAttempts,
      droppedCount: 0,
      blockCount: 0,
      ttftMs: null,
      latencyMs: payload.latencyMs,
      usage: payload.usage,
      detail: 'Patch modified sibling components or immutable target metadata',
    };
  }

  const firstPass = payload.repairAttempts === 0;
  return {
    id: testCase.id,
    name: testCase.name,
    category: testCase.category,
    mode: 'patch',
    model: payload.model,
    firstPass,
    finalPass: true,
    validationOutcome: firstPass ? 'first_pass' : 'repaired',
    repairAttempts: payload.repairAttempts,
    droppedCount: 0,
    blockCount: 1,
    ttftMs: null,
    latencyMs: payload.latencyMs,
    usage: payload.usage,
    repairedFromIssues: payload.repairedFromIssues,
    detail: `${payload.patch.length} ops: ${payload.patch.map((op) => `${op.op} ${op.path}`).join(', ')}`,
  };
}

function formatPercent(numerator: number, denominator: number): string {
  if (denominator === 0) return 'N/A';
  return `${((numerator / denominator) * 100).toFixed(1)}% (${numerator}/${denominator})`;
}

function averageOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((acc, value) => acc + value, 0);
  return Math.round(total / values.length);
}

function buildEvalReportMarkdown(options: {
  readonly baseUrl: string;
  readonly startedAtIso: string;
  readonly totalDurationMs: number;
  readonly results: readonly EvalCaseResult[];
}): string {
  const { results } = options;
  const total = results.length;
  const firstPassCount = results.filter((r) => r.firstPass).length;
  const finalPassCount = results.filter((r) => r.finalPass).length;
  const repairedCount = results.filter((r) => r.validationOutcome === 'repaired').length;
  const fallbackCount = results.filter(
    (r) => r.validationOutcome === 'partial_fallback',
  ).length;
  const failedCount = results.filter((r) => r.validationOutcome === 'failed').length;

  const pageResults = results.filter((r) => r.mode === 'page');
  const patchResults = results.filter((r) => r.mode === 'patch');

  const ttftValues = pageResults
    .map((r) => r.ttftMs)
    .filter((value): value is number => value !== null);
  const avgTtftMs = averageOf(ttftValues);
  const avgPageLatencyMs = averageOf(pageResults.map((r) => r.latencyMs));
  const avgPatchLatencyMs = averageOf(patchResults.map((r) => r.latencyMs));
  const avgOverallLatencyMs = averageOf(results.map((r) => r.latencyMs));

  const usageRows = results
    .map((r) => r.usage)
    .filter((u): u is TokenUsage => u !== undefined);
  const avgInputTokens = averageOf(usageRows.map((u) => u.inputTokens));
  const avgOutputTokens = averageOf(usageRows.map((u) => u.outputTokens));
  const avgTotalTokens = averageOf(usageRows.map((u) => u.totalTokens));
  const totalTokensConsumed = usageRows.reduce((acc, u) => acc + u.totalTokens, 0);

  const detectedModels = Array.from(
    new Set(results.map((r) => r.model).filter((m) => m !== 'unknown')),
  );

  const lines: string[] = [
    '# SchemaCraft AI Benchmark Evaluation Report',
    '',
    `- **Generated At**: \`${options.startedAtIso}\``,
    `- **Target Server**: \`${options.baseUrl}\``,
    `- **LLM Model**: \`${detectedModels.join(', ') || 'N/A'}\``,
    `- **Total Cases**: ${total} (${pageResults.length} Full-Page Streaming / ${patchResults.length} Single-Component Patch)`,
    `- **Total Suite Duration**: ${(options.totalDurationMs / 1000).toFixed(1)}s`,
    '',
    '## 1. Summary Metrics',
    '',
    '| Metric | Value | Notes |',
    '| --- | --- | --- |',
    `| **First-Pass Schema Rate** | ${formatPercent(firstPassCount, total)} | 首次生成即無錯誤通過 Zod 協議與範圍校驗 |`,
    `| **Post-Repair Final Pass Rate** | ${formatPercent(finalPassCount, total)} | 含自愈修復成功（${repairedCount} 例），不含 \`partial_fallback\` |`,
    `| **Partial Fallback Count** | ${fallbackCount} / ${total} | 2 次自愈後安全保留合法組件並略過異常區塊 |`,
    `| **Hard Failure Count** | ${failedCount} / ${total} | 徹底攔截且未產出有效結構之用例數 |`,
    `| **Avg Streaming TTFT** | ${avgTtftMs !== null ? `${avgTtftMs} ms` : 'N/A'} | 全頁串流 \`/api/generate\` 首個有效字元延遲 (${ttftValues.length} 例) |`,
    `| **Avg E2E Latency (Page / Patch / All)** | ${avgPageLatencyMs ?? '-'} ms / ${avgPatchLatencyMs ?? '-'} ms / ${avgOverallLatencyMs ?? '-'} ms | 含護欄校驗與修復循環之端到端耗時 |`,
    `| **Avg Input / Output / Total Tokens** | ${avgInputTokens ?? '-'} / ${avgOutputTokens ?? '-'} / ${avgTotalTokens ?? '-'} | 涵蓋已回報用量之 ${usageRows.length}/${total} 筆請求（總計 ${totalTokensConsumed} tokens） |`,
    '',
    '## 2. Breakdown by Dimension',
    '',
    '| Category | Cases | First-Pass | Final Pass | Partial Fallback | Avg Total Tokens |',
    '| --- | --- | --- | --- | --- | --- |',
  ];

  const categories: readonly EvalCategory[] = [
    'promo',
    'vague',
    'long_copy',
    'dirty_induction',
    'patch',
  ];
  for (const cat of categories) {
    const subset = results.filter((r) => r.category === cat);
    if (subset.length === 0) continue;
    const catFirst = subset.filter((r) => r.firstPass).length;
    const catFinal = subset.filter((r) => r.finalPass).length;
    const catFallback = subset.filter(
      (r) => r.validationOutcome === 'partial_fallback',
    ).length;
    const catAvgTokens = averageOf(
      subset
        .map((r) => r.usage?.totalTokens)
        .filter((v): v is number => v !== undefined),
    );
    lines.push(
      `| ${CATEGORY_LABELS[cat]} (\`${cat}\`) | ${subset.length} | ${formatPercent(catFirst, subset.length)} | ${formatPercent(catFinal, subset.length)} | ${catFallback} | ${catAvgTokens ?? 'N/A'} |`,
    );
  }

  lines.push(
    '',
    '## 3. Per-Case Results',
    '',
    '| ID | Case | Mode | Outcome | Repairs | TTFT | Latency | Tokens (In / Out / Total) | Output Summary |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );

  for (const item of results) {
    const tokenText = item.usage
      ? `${item.usage.inputTokens} / ${item.usage.outputTokens} / ${item.usage.totalTokens}`
      : 'N/A';
    const ttftText = item.ttftMs !== null ? `${item.ttftMs} ms` : '-';
    const safeDetail = item.detail.replace(/\|/g, '\\|');
    lines.push(
      `| \`${item.id}\` | ${item.name} | \`${item.mode}\` | \`${item.validationOutcome}\` | ${item.repairAttempts} | ${ttftText} | ${item.latencyMs} ms | ${tokenText} | ${safeDetail} |`,
    );
  }

  const annotatedCases = results.filter(
    (r) =>
      (r.repairedFromIssues && r.repairedFromIssues.length > 0) ||
      (r.failureIssues && r.failureIssues.length > 0) ||
      r.validationOutcome === 'failed',
  );

  lines.push('', '## 4. Guardrail Self-Correction & Failure Diagnostics', '');
  if (annotatedCases.length === 0) {
    lines.push('All test cases passed cleanly without guardrail interventions or failures.');
  } else {
    for (const item of annotatedCases) {
      lines.push(`### \`${item.id}\` — ${item.name} (\`${item.validationOutcome}\`)`);
      if (item.repairedFromIssues && item.repairedFromIssues.length > 0) {
        lines.push('- **Initial Issues Caught Before Repair**:');
        for (const issue of item.repairedFromIssues.slice(0, 6)) {
          lines.push(`  - \`${issue.path}\`: ${issue.message}`);
        }
      }
      if (item.failureIssues && item.failureIssues.length > 0) {
        lines.push('- **Remaining / Guardrail Issues**:');
        for (const issue of item.failureIssues.slice(0, 6)) {
          lines.push(`  - \`${issue.path}\`: ${issue.message}`);
        }
      }
      if (item.validationOutcome === 'failed' && (!item.failureIssues || item.failureIssues.length === 0)) {
        lines.push(`- **Reason**: ${item.detail}`);
      }
      lines.push('');
    }
  }

  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  loadEnvLocalIfPresent();
  const options = parseCliArgs(process.argv.slice(2));

  const rawDatasetText = await readFile(DEFAULT_DATASET_PATH, 'utf8');
  const parsedDataset = EvalDatasetSchema.safeParse(JSON.parse(rawDatasetText));
  if (!parsedDataset.success) {
    console.error('Invalid evals/dataset.json:', parsedDataset.error.flatten());
    process.exitCode = 1;
    return;
  }

  const selectedCases: readonly EvalCase[] = options.onlyId
    ? parsedDataset.data.filter((item) => item.id === options.onlyId)
    : parsedDataset.data;

  if (selectedCases.length === 0) {
    console.error(`No eval case found matching --only "${options.onlyId ?? ''}".`);
    process.exitCode = 1;
    return;
  }

  await ensureServerHealthy(options.baseUrl);

  const startedAtIso = new Date().toISOString();
  const suiteStartMs = Date.now();
  const results: EvalCaseResult[] = [];

  console.log(
    `\nRunning ${selectedCases.length} SchemaCraft eval case(s) against ${options.baseUrl}...\n`,
  );

  for (let index = 0; index < selectedCases.length; index += 1) {
    const testCase = selectedCases[index];
    const prefix = `[${index + 1}/${selectedCases.length}] ${testCase.id} (${testCase.mode})`;
    process.stdout.write(`${prefix} ... `);

    const caseResult =
      testCase.mode === 'page'
        ? await runPageEvalCase(options.baseUrl, testCase)
        : await runPatchEvalCase(options.baseUrl, testCase);

    results.push(caseResult);

    const tokenLabel = caseResult.usage
      ? `${caseResult.usage.totalTokens} tok`
      : 'tok n/a';
    const ttftLabel =
      caseResult.ttftMs !== null ? `ttft ${caseResult.ttftMs}ms, ` : '';
    console.log(
      `${caseResult.validationOutcome.toUpperCase()} (${ttftLabel}${caseResult.latencyMs}ms, repairs: ${caseResult.repairAttempts}, ${tokenLabel})`,
    );
    if (caseResult.validationOutcome !== 'first_pass') {
      console.log(`   -> ${caseResult.detail}`);
    }
  }

  const totalDurationMs = Date.now() - suiteStartMs;
  const firstPassCount = results.filter((r) => r.firstPass).length;
  const finalPassCount = results.filter((r) => r.finalPass).length;
  const fallbackCount = results.filter(
    (r) => r.validationOutcome === 'partial_fallback',
  ).length;
  const avgTtftMs = averageOf(
    results
      .map((r) => r.ttftMs)
      .filter((value): value is number => value !== null),
  );
  const avgTotalTokens = averageOf(
    results
      .map((r) => r.usage?.totalTokens)
      .filter((value): value is number => value !== undefined),
  );

  console.log('\n──────────────────── Summary ────────────────────');
  console.log(
    `First-Pass Rate : ${formatPercent(firstPassCount, results.length)}`,
  );
  console.log(
    `Final Pass Rate : ${formatPercent(finalPassCount, results.length)} (partial_fallback: ${fallbackCount})`,
  );
  console.log(
    `Avg Page TTFT   : ${avgTtftMs !== null ? `${avgTtftMs} ms` : 'N/A'}`,
  );
  console.log(
    `Avg Total Tokens: ${avgTotalTokens !== null ? `${avgTotalTokens} tokens` : 'N/A'}`,
  );
  console.log(`Total Elapsed   : ${(totalDurationMs / 1000).toFixed(1)}s`);

  if (options.writeReport) {
    const markdown = buildEvalReportMarkdown({
      baseUrl: options.baseUrl,
      startedAtIso,
      totalDurationMs,
      results,
    });
    await writeFile(options.outPath, markdown, 'utf8');
    console.log(`Report saved to : ${path.relative(process.cwd(), options.outPath)}\n`);
  } else {
    console.log('Report skipped (--only / --skip-report mode).\n');
  }
}

void main().catch((error) => {
  console.error('\nEval run failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
