import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { isStorageError, type StorageErrorCode } from '@/lib/storage';
import type { ApiErrorResponse } from '@/schemas/api';
import { PageIdSchema } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * API Route Shared Helpers
 * ─────────────────────────────────────────────────────────────
 * 統一管理 HTTP `no-store` 回應標頭、`StorageErrorCode` 狀態碼映射、
 * JSON 请求体安全解析及 `pageId` 路徑參數校驗。
 */

export type RouteErrorCode = StorageErrorCode | 'UNKNOWN_ERROR';

export const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
} as const;

const HTTP_STATUS_BY_STORAGE_ERROR: Record<RouteErrorCode, number> = {
  REDIS_CONFIG_MISSING: 503,
  REDIS_UNAVAILABLE: 503,
  REDIS_TIMEOUT: 503,
  VALIDATION_FAILED: 500,
  CORRUPTED_RECORD: 500,
  UNKNOWN_ERROR: 500,
};

export function getStorageErrorStatus(code: RouteErrorCode): number {
  return HTTP_STATUS_BY_STORAGE_ERROR[code];
}

export function resolveStorageErrorInfo(
  error: unknown,
  fallbackMessage: string,
): { readonly code: RouteErrorCode; readonly message: string; readonly status: number } {
  const code: RouteErrorCode = isStorageError(error) ? error.code : 'UNKNOWN_ERROR';
  const message = error instanceof Error ? error.message : fallbackMessage;
  return {
    code,
    message,
    status: getStorageErrorStatus(code),
  };
}

export function jsonNoStore<T>(body: T, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

export function jsonError(
  status: number,
  error: string,
  options?: {
    readonly code?: string;
    readonly issues?: readonly ValidationIssue[];
  },
): Response {
  const payload: ApiErrorResponse = {
    error,
    ...(options?.code ? { code: options.code } : {}),
    ...(options?.issues && options.issues.length > 0 ? { issues: [...options.issues] } : {}),
  };
  return jsonNoStore(payload, status);
}

export function jsonStorageError(
  contextLabel: string,
  error: unknown,
  fallbackMessage: string,
): Response {
  const { code, message, status } = resolveStorageErrorInfo(error, fallbackMessage);
  console.error(`[${contextLabel}] storage error`, { code, message });
  return jsonError(status, message, { code });
}

export async function parseJsonBody(
  request: Request,
): Promise<{ readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly response: Response }> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: jsonError(400, 'Invalid JSON request body', { code: 'INVALID_JSON' }),
    };
  }
}

export function parsePageIdParam(
  rawPageId: string,
): { readonly ok: true; readonly pageId: string } | { readonly ok: false; readonly response: Response } {
  const parsed = PageIdSchema.safeParse(rawPageId);
  if (!parsed.success) {
    const issues = formatZodIssues(parsed.error);
    return {
      ok: false,
      response: jsonError(400, issues[0]?.message ?? 'Invalid pageId parameter', {
        code: 'INVALID_PAGE_ID',
        issues,
      }),
    };
  }
  return { ok: true, pageId: parsed.data };
}
