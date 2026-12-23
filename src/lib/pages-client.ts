import type { z } from 'zod';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import {
  ApiErrorResponseSchema,
  DeletePageResponseSchema,
  ListPagesResponseSchema,
  SeedPagesResponseSchema,
  SinglePageResponseSchema,
  type DeletePageResponse,
  type ListPagesResponse,
  type PublishPageRequest,
  type SaveDraftRequest,
  type SeedPagesResponse,
  type SinglePageResponse,
} from '@/schemas/api';
import type { PageDocument } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * Pages Client API Service
 * ─────────────────────────────────────────────────────────────
 * 統一封裝前端對 `/api/pages*` 的網路請求：
 * - React UI 組件不得直接呼叫原生 `fetch`
 * - 所有請求強制掛載 `AbortController` 超時中斷（預設 10 秒）
 * - 所有成功與錯誤回應一律經過 Zod `safeParse()` 校驗
 */

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export type ApiRequestOptions = {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

export type ApiClientSuccess<T> = {
  readonly ok: true;
  readonly data: T;
};

export type ApiClientFailure = {
  readonly ok: false;
  readonly status: number;
  readonly message: string;
  readonly code?: string;
  readonly issues?: readonly ValidationIssue[];
  readonly aborted?: boolean;
};

export type ApiClientResult<T> = ApiClientSuccess<T> | ApiClientFailure;

async function requestJson<T>(
  url: string,
  init: RequestInit,
  responseSchema: z.ZodType<T>,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<T>> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      message: 'Request aborted',
      code: 'REQUEST_ABORTED',
      aborted: true,
    };
  }

  const handleExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });

    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }

    if (!response.ok) {
      const parsedError = ApiErrorResponseSchema.safeParse(rawBody);
      if (parsedError.success) {
        return {
          ok: false,
          status: response.status,
          message: parsedError.data.error,
          code: parsedError.data.code,
          issues: parsedError.data.issues,
        };
      }
      return {
        ok: false,
        status: response.status,
        message: `Request failed with HTTP ${response.status}`,
        code: 'HTTP_ERROR',
      };
    }

    const parsedData = responseSchema.safeParse(rawBody);
    if (!parsedData.success) {
      const issues = formatZodIssues(parsedData.error);
      return {
        ok: false,
        status: response.status,
        message: issues[0]
          ? `Invalid API response (${issues[0].path}: ${issues[0].message})`
          : 'Unexpected API response format',
        code: 'INVALID_API_RESPONSE',
        issues,
      };
    }

    return { ok: true, data: parsedData.data };
  } catch (error) {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        message: 'Request aborted',
        code: 'REQUEST_ABORTED',
        aborted: true,
      };
    }
    if (timedOut) {
      return {
        ok: false,
        status: 408,
        message: `Request timed out after ${timeoutMs}ms, please retry`,
        code: 'REQUEST_TIMEOUT',
      };
    }
    return {
      ok: false,
      status: 0,
      message:
        error instanceof Error
          ? error.message
          : 'Network error while communicating with server',
      code: 'NETWORK_ERROR',
    };
  } finally {
    clearTimeout(timeoutHandle);
    externalSignal?.removeEventListener('abort', handleExternalAbort);
  }
}

export function listPagesRequest(
  options?: ApiRequestOptions,
): Promise<ApiClientResult<ListPagesResponse>> {
  return requestJson('/api/pages', { method: 'GET' }, ListPagesResponseSchema, options);
}

export function getPageRequest(
  pageId: string,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<SinglePageResponse>> {
  return requestJson(
    `/api/pages/${encodeURIComponent(pageId)}`,
    { method: 'GET' },
    SinglePageResponseSchema,
    options,
  );
}

export function createPageRequest(
  document: PageDocument,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<SinglePageResponse>> {
  return requestJson(
    '/api/pages',
    { method: 'POST', body: JSON.stringify(document) },
    SinglePageResponseSchema,
    options,
  );
}

export function savePageDraftRequest(
  pageId: string,
  payload: SaveDraftRequest,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<SinglePageResponse>> {
  return requestJson(
    `/api/pages/${encodeURIComponent(pageId)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
    SinglePageResponseSchema,
    options,
  );
}

export function deletePageRequest(
  pageId: string,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<DeletePageResponse>> {
  return requestJson(
    `/api/pages/${encodeURIComponent(pageId)}`,
    { method: 'DELETE' },
    DeletePageResponseSchema,
    options,
  );
}

export function resetDemoDataRequest(
  options?: ApiRequestOptions,
): Promise<ApiClientResult<SeedPagesResponse>> {
  return requestJson(
    '/api/pages/seed',
    { method: 'POST' },
    SeedPagesResponseSchema,
    options,
  );
}

export function publishPageRequest(
  pageId: string,
  payload?: PublishPageRequest,
  options?: ApiRequestOptions,
): Promise<ApiClientResult<SinglePageResponse>> {
  return requestJson(
    `/api/pages/${encodeURIComponent(pageId)}/publish`,
    {
      method: 'POST',
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    },
    SinglePageResponseSchema,
    options,
  );
}
