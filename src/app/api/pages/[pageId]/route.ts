import { connection } from 'next/server';
import {
  jsonError,
  jsonNoStore,
  jsonStorageError,
  parseJsonBody,
  parsePageIdParam,
} from '@/lib/api-response';
import { formatZodIssues } from '@/lib/patch';
import { deletePage, getPageById, savePage } from '@/lib/storage';
import {
  SaveDraftRequestSchema,
  type DeletePageResponse,
  type SinglePageResponse,
} from '@/schemas/api';
import type { PageDocument } from '@/schemas/page';

type PageRouteContext = {
  readonly params: Promise<{ pageId: string }>;
};

/**
 * GET /api/pages/[pageId]
 * 依 pageId 讀取單頁資料；路徑不合法回傳 400，不存在回傳 404。
 */
export async function GET(
  _request: Request,
  context: PageRouteContext,
): Promise<Response> {
  await connection();

  const { pageId } = await context.params;
  const parsedId = parsePageIdParam(pageId);
  if (!parsedId.ok) return parsedId.response;

  try {
    const page = await getPageById(parsedId.pageId);
    if (!page) {
      return jsonError(404, `Page "${parsedId.pageId}" not found`, {
        code: 'PAGE_NOT_FOUND',
      });
    }

    const payload: SinglePageResponse = { page };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError(
      'api/pages/[pageId]:GET',
      error,
      'Failed to load page from Redis',
    );
  }
}

/**
 * PUT /api/pages/[pageId]
 * 保存頁面草稿（title 與 draftComponents）：
 * 強制保留服務端既有的 `publishedComponents` 與 `status`，不允許透過草稿端點越權變更發布快照。
 */
export async function PUT(
  request: Request,
  context: PageRouteContext,
): Promise<Response> {
  const { pageId } = await context.params;
  const parsedId = parsePageIdParam(pageId);
  if (!parsedId.ok) return parsedId.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsedBody = SaveDraftRequestSchema.safeParse(bodyResult.data);
  if (!parsedBody.success) {
    const issues = formatZodIssues(parsedBody.error);
    return jsonError(
      400,
      issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid draft payload',
      { code: 'VALIDATION_FAILED', issues },
    );
  }

  if (parsedBody.data.id !== undefined && parsedBody.data.id !== parsedId.pageId) {
    const mismatchMessage = `Body id "${parsedBody.data.id}" must match route pageId "${parsedId.pageId}"`;
    return jsonError(400, mismatchMessage, {
      code: 'PAGE_ID_MISMATCH',
      issues: [{ path: 'id', message: mismatchMessage }],
    });
  }

  try {
    const existingPage = await getPageById(parsedId.pageId);
    if (!existingPage) {
      return jsonError(404, `Page "${parsedId.pageId}" not found`, {
        code: 'PAGE_NOT_FOUND',
      });
    }

    const draftCandidate: PageDocument = {
      id: existingPage.id,
      title: parsedBody.data.title,
      status: existingPage.status,
      updatedAt: existingPage.updatedAt,
      draftComponents: parsedBody.data.draftComponents,
      publishedComponents: existingPage.publishedComponents,
    };

    const savedPage = await savePage(draftCandidate);
    const payload: SinglePageResponse = { page: savedPage };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError(
      'api/pages/[pageId]:PUT',
      error,
      'Failed to save draft to Redis',
    );
  }
}

/**
 * DELETE /api/pages/[pageId]
 * 自 Upstash Redis 刪除指定頁面；不存在回傳 404。
 */
export async function DELETE(
  _request: Request,
  context: PageRouteContext,
): Promise<Response> {
  const { pageId } = await context.params;
  const parsedId = parsePageIdParam(pageId);
  if (!parsedId.ok) return parsedId.response;

  try {
    const deleted = await deletePage(parsedId.pageId);
    if (!deleted) {
      return jsonError(404, `Page "${parsedId.pageId}" not found`, {
        code: 'PAGE_NOT_FOUND',
      });
    }

    const payload: DeletePageResponse = {
      deleted: true,
      pageId: parsedId.pageId,
    };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError(
      'api/pages/[pageId]:DELETE',
      error,
      'Failed to delete page from Redis',
    );
  }
}
