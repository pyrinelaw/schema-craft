'use server';

import { revalidatePath } from 'next/cache';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { getPageById, isStorageError, savePage } from '@/lib/storage';
import { PageDocumentSchema, type PageDocument } from '@/schemas/page';

export type CreatePageActionResult =
  | { readonly ok: true; readonly page: PageDocument }
  | {
      readonly ok: false;
      readonly issues: readonly ValidationIssue[];
      readonly message: string;
    };

/**
 * 新建空白頁或導入 Schema JSON 的 Server Action：
 * 強制執行 `PageDocumentSchema.safeParse()` 與重複 ID 檢查後寫入 Upstash Redis。
 */
export async function createPageAction(
  input: unknown,
): Promise<CreatePageActionResult> {
  const parsed = PageDocumentSchema.safeParse(input);
  if (!parsed.success) {
    const issues = formatZodIssues(parsed.error);
    return {
      ok: false,
      issues,
      message: issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Schema 校驗失敗',
    };
  }

  try {
    const existing = await getPageById(parsed.data.id);
    if (existing) {
      const duplicateMessage = `Page ID "${parsed.data.id}" already exists`;
      return {
        ok: false,
        issues: [{ path: 'id', message: duplicateMessage }],
        message: duplicateMessage,
      };
    }

    const savedPage = await savePage(parsed.data);
    revalidatePath('/');
    return { ok: true, page: savedPage };
  } catch (error) {
    const message = isStorageError(error)
      ? `${error.code}: ${error.message}`
      : '無法儲存頁面至 Redis，請稍後重試';
    return {
      ok: false,
      issues: [{ path: '(storage)', message }],
      message,
    };
  }
}
