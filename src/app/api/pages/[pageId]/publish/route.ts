import { jsonError, jsonNoStore, jsonStorageError, parsePageIdParam } from '@/lib/api-response';
import { formatZodIssues } from '@/lib/patch';
import { getPageById, savePage } from '@/lib/storage';
import { PublishPageRequestSchema, type SinglePageResponse } from '@/schemas/api';
import type { PageDocument } from '@/schemas/page';

type PublishRouteContext = {
  readonly params: Promise<{ pageId: string }>;
};

/**
 * POST /api/pages/[pageId]/publish
 * 鎖定發布目前頁面草稿：
 * - 若請求攜帶最新合法 `{ title, draftComponents }`，先同步最新草稿後再一併鎖定為 `publishedComponents`
 * - 若請求未帶 Body，則直接鎖定複製 Redis 既有 `draftComponents` 為 `publishedComponents`
 * - 允許發布空白畫布（0 個組件）並更新 `status: 'published'`（純持久化，無 TTL）
 */
export async function POST(
  request: Request,
  context: PublishRouteContext,
): Promise<Response> {
  const { pageId } = await context.params;
  const parsedId = parsePageIdParam(pageId);
  if (!parsedId.ok) return parsedId.response;

  let rawBodyText = '';
  try {
    rawBodyText = await request.text();
  } catch {
    return jsonError(400, 'Failed to read request body', { code: 'INVALID_BODY' });
  }

  let bodyOverride: {
    readonly title: PageDocument['title'];
    readonly draftComponents: PageDocument['draftComponents'];
  } | null = null;

  if (rawBodyText.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBodyText);
    } catch {
      return jsonError(400, 'Invalid JSON request body', { code: 'INVALID_JSON' });
    }

    const parsedBody = PublishPageRequestSchema.safeParse(parsedJson);
    if (!parsedBody.success) {
      const issues = formatZodIssues(parsedBody.error);
      return jsonError(
        400,
        issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid publish payload',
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

    bodyOverride = {
      title: parsedBody.data.title,
      draftComponents: parsedBody.data.draftComponents,
    };
  }

  try {
    const existingPage = await getPageById(parsedId.pageId);
    if (!existingPage) {
      return jsonError(404, `Page "${parsedId.pageId}" not found`, {
        code: 'PAGE_NOT_FOUND',
      });
    }

    const nextDraftComponents = bodyOverride
      ? bodyOverride.draftComponents
      : existingPage.draftComponents;

    const publishCandidate: PageDocument = {
      id: existingPage.id,
      title: bodyOverride ? bodyOverride.title : existingPage.title,
      status: 'published',
      updatedAt: existingPage.updatedAt,
      draftComponents: nextDraftComponents,
      publishedComponents: structuredClone(nextDraftComponents),
    };

    const publishedPage = await savePage(publishCandidate);
    const payload: SinglePageResponse = { page: publishedPage };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError(
      'api/pages/[pageId]/publish:POST',
      error,
      'Failed to publish page snapshot to Redis',
    );
  }
}
