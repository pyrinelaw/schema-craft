import { applyPatch, compare, deepClone, JsonPatchError } from 'fast-json-patch';
import { z } from 'zod';
import { PageDocumentSchema, type Component, type ComponentType, type PageDocument } from '@/schemas/page';
import { getComponentRegistryEntry } from '@/schemas/registry';

/**
 * ─────────────────────────────────────────────────────────────
 * JSON Patch (RFC 6902) 增量補丁與確定性校驗引擎
 * ─────────────────────────────────────────────────────────────
 * 所有狀態修改皆必須通過 RFC 6902 Patch 與 `PageDocumentSchema.safeParse()`
 * 雙重閘門；只有完全合法的新文檔才會產出並回傳逆向補丁（`inversePatch`）。
 */

const JsonPointerPathSchema = z
  .string()
  .refine(
    (value) => value === '' || value.startsWith('/'),
    'JSON Pointer path must be empty or start with "/"',
  );

export const JsonPatchOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), path: JsonPointerPathSchema, value: z.unknown() }),
  z.object({ op: z.literal('remove'), path: JsonPointerPathSchema }),
  z.object({ op: z.literal('replace'), path: JsonPointerPathSchema, value: z.unknown() }),
  z.object({ op: z.literal('move'), from: JsonPointerPathSchema, path: JsonPointerPathSchema }),
  z.object({ op: z.literal('copy'), from: JsonPointerPathSchema, path: JsonPointerPathSchema }),
  z.object({ op: z.literal('test'), path: JsonPointerPathSchema, value: z.unknown() }),
]);

export const JsonPatchArraySchema = z.array(JsonPatchOperationSchema);
export type JsonPatchOperation = z.infer<typeof JsonPatchOperationSchema>;

export type ValidationIssue = {
  readonly path: string;
  readonly message: string;
  readonly code?: string;
};

export type PatchFailureStage = 'patch-schema' | 'patch-apply' | 'document-schema';

export type PatchApplySuccess = {
  readonly ok: true;
  readonly document: PageDocument;
  readonly patch: readonly JsonPatchOperation[];
  readonly inversePatch: readonly JsonPatchOperation[];
};

export type PatchApplyFailure = {
  readonly ok: false;
  readonly stage: PatchFailureStage;
  readonly issues: readonly ValidationIssue[];
};

export type PatchApplyResult = PatchApplySuccess | PatchApplyFailure;

export function formatZodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
    message: issue.message,
    code: issue.code,
  }));
}

function extractPatchErrorDetails(error: unknown): ValidationIssue[] {
  if (error instanceof JsonPatchError) {
    const pointer =
      error.operation && 'path' in error.operation && typeof error.operation.path === 'string'
        ? error.operation.path
        : '(patch)';
    return [{ path: pointer, message: error.message, code: error.name }];
  }

  return [
    {
      path: '(patch)',
      message: error instanceof Error ? error.message : 'Failed to apply JSON Patch',
    },
  ];
}

/**
 * 將 RFC 6902 補丁序列安全套用至 PageDocument（絕不突變原始文檔）：
 * 1. 校驗補丁序列結構合法性。
 * 2. 以禁止原型鏈修改模式試算補丁。
 * 3. 對結果執行 `PageDocumentSchema.safeParse()`；僅於完全合法時回傳新文檔與 `inversePatch`。
 */
export function applyValidatedPatch(doc: PageDocument, rawPatches: unknown): PatchApplyResult {
  const parsedPatches = JsonPatchArraySchema.safeParse(rawPatches);
  if (!parsedPatches.success) {
    return {
      ok: false,
      stage: 'patch-schema',
      issues: formatZodIssues(parsedPatches.error),
    };
  }

  let patchedCandidate: unknown;
  try {
    const result = applyPatch(
      deepClone(doc),
      deepClone(parsedPatches.data),
      true,
      false,
      true,
    );
    patchedCandidate = result.newDocument;
  } catch (error) {
    return {
      ok: false,
      stage: 'patch-apply',
      issues: extractPatchErrorDetails(error),
    };
  }

  const parsedDoc = PageDocumentSchema.safeParse(patchedCandidate);
  if (!parsedDoc.success) {
    return {
      ok: false,
      stage: 'document-schema',
      issues: formatZodIssues(parsedDoc.error),
    };
  }

  const inversePatch = JsonPatchArraySchema.parse(compare(parsedDoc.data, doc));

  return {
    ok: true,
    document: parsedDoc.data,
    patch: parsedPatches.data,
    inversePatch,
  };
}

/**
 * 校驗候選文檔（例如來自右側 JSON 編輯器）並與前版文檔比對產出標準雙向 Patch。
 */
export function diffDocumentWithPatches(
  prevDoc: PageDocument,
  candidateDoc: unknown,
): PatchApplyResult {
  const parsedDoc = PageDocumentSchema.safeParse(candidateDoc);
  if (!parsedDoc.success) {
    return {
      ok: false,
      stage: 'document-schema',
      issues: formatZodIssues(parsedDoc.error),
    };
  }

  const forwardPatch = JsonPatchArraySchema.parse(compare(prevDoc, parsedDoc.data));
  const inversePatch = JsonPatchArraySchema.parse(compare(parsedDoc.data, prevDoc));

  return {
    ok: true,
    document: parsedDoc.data,
    patch: forwardPatch,
    inversePatch,
  };
}

function generateUniqueComponentId(doc: PageDocument, componentType: ComponentType): string {
  const existingIds = new Set([
    ...doc.draftComponents.map((item) => item.id),
    ...doc.publishedComponents.map((item) => item.id),
  ]);
  const slugPrefix = `cmp_${componentType.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}`;

  let sequence = 1;
  while (existingIds.has(`${slugPrefix}_${String(sequence).padStart(2, '0')}`)) {
    sequence += 1;
  }
  return `${slugPrefix}_${String(sequence).padStart(2, '0')}`;
}

/**
 * 依據組件註冊表的 `defaultProps` 建構合法組件並產出 RFC 6902 `add` 補丁。
 */
export function createAddComponentPatch(
  doc: PageDocument,
  componentType: ComponentType,
  insertAfterComponentId?: string | null,
): { readonly component: Component; readonly patch: readonly JsonPatchOperation[] } {
  const entry = getComponentRegistryEntry(componentType);
  const componentId = generateUniqueComponentId(doc, componentType);
  const candidate = entry.componentSchema.parse({
    id: componentId,
    type: componentType,
    props: deepClone(entry.defaultProps),
  });

  const insertAfterIndex = insertAfterComponentId
    ? doc.draftComponents.findIndex((item) => item.id === insertAfterComponentId)
    : -1;
  const path =
    insertAfterIndex >= 0
      ? `/draftComponents/${insertAfterIndex + 1}`
      : '/draftComponents/-';

  return {
    component: candidate,
    patch: [{ op: 'add', path, value: candidate }],
  };
}

/**
 * 產出移除指定草稿組件的 RFC 6902 `remove` 補丁（找不到目標時回傳 null）。
 */
export function createRemoveComponentPatch(
  doc: PageDocument,
  componentId: string,
): readonly JsonPatchOperation[] | null {
  const targetIndex = doc.draftComponents.findIndex((item) => item.id === componentId);
  if (targetIndex < 0) return null;
  return [{ op: 'remove', path: `/draftComponents/${targetIndex}` }];
}

/**
 * 比較兩份頁面文檔的草稿可持久化欄位（title 與 draftComponents）是否存在實質差異。
 */
export function hasDraftChanges(
  persistedDoc: PageDocument,
  currentDoc: PageDocument,
): boolean {
  if (persistedDoc.title !== currentDoc.title) return true;
  return (
    compare(
      { draftComponents: persistedDoc.draftComponents },
      { draftComponents: currentDoc.draftComponents },
    ).length > 0
  );
}

/**
 * 比較當前頁面草稿與線上發布快照是否存在尚未發布的差異。
 */
export function hasUnpublishedChanges(doc: PageDocument): boolean {
  if (doc.status !== 'published') return true;
  return (
    compare(
      { components: doc.publishedComponents },
      { components: doc.draftComponents },
    ).length > 0
  );
}
