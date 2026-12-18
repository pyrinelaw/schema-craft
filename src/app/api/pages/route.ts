import { connection } from 'next/server';
import {
  jsonError,
  jsonNoStore,
  jsonStorageError,
  parseJsonBody,
} from '@/lib/api-response';
import { formatZodIssues } from '@/lib/patch';
import { getPageById, listPages, savePage } from '@/lib/storage';
import type { ListPagesResponse, SinglePageResponse } from '@/schemas/api';
import { PageDocumentSchema } from '@/schemas/page';

/**
 * GET /api/pages
 * 列出 Upstash Redis 中所有通過 Zod 校驗的頁面（空庫時自動寫入 Seed 示範頁）。
 */
export async function GET(): Promise<Response> {
  await connection();

  try {
    const { pages, seededNow, skippedPageIds } = await listPages();
    const payload: ListPagesResponse = {
      pages,
      total: pages.length,
      seededNow,
      skippedPageIds,
    };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError('api/pages:GET', error, 'Failed to list pages from Redis');
  }
}

/**
 * POST /api/pages
 * 新建空白頁面或導入頁面 Schema：
 * 強制經 `PageDocumentSchema.safeParse()` 校驗並檢查 ID 衝突後寫入 Upstash Redis。
 */
export async function POST(request: Request): Promise<Response> {
  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = PageDocumentSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    const issues = formatZodIssues(parsed.error);
    return jsonError(400, issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Schema validation failed', {
      code: 'VALIDATION_FAILED',
      issues,
    });
  }

  try {
    const existing = await getPageById(parsed.data.id);
    if (existing) {
      const duplicateMessage = `Page ID "${parsed.data.id}" already exists`;
      return jsonError(409, duplicateMessage, {
        code: 'PAGE_ID_CONFLICT',
        issues: [{ path: 'id', message: duplicateMessage }],
      });
    }

    const savedPage = await savePage(parsed.data);
    const payload: SinglePageResponse = { page: savedPage };
    return jsonNoStore(payload, 201);
  } catch (error) {
    return jsonStorageError('api/pages:POST', error, 'Failed to create page in Redis');
  }
}
