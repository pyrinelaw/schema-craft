import { connection } from 'next/server';
import { isStorageError, listPages, pingRedis, type StorageErrorCode } from '@/lib/storage';

/**
 * GET /api/health
 * 驗證 Upstash Redis 連通性，並確保 Seed 數據已寫入且可讀回。
 *
 * 註：專案啟用 Cache Components，不支援 `dynamic` / `runtime` 段落配置，
 * 改以 `await connection()` 明確聲明此端點必須在請求時執行，禁止被預渲染快取。
 */

type HealthErrorCode = StorageErrorCode | 'UNKNOWN_ERROR';

const HTTP_STATUS_BY_ERROR_CODE: Record<HealthErrorCode, number> = {
  REDIS_CONFIG_MISSING: 503,
  REDIS_UNAVAILABLE: 503,
  REDIS_TIMEOUT: 503,
  VALIDATION_FAILED: 500,
  CORRUPTED_RECORD: 500,
  UNKNOWN_ERROR: 500,
};

export async function GET(): Promise<Response> {
  await connection();
  const checkedAt = new Date().toISOString();

  try {
    const { latencyMs } = await pingRedis();
    const { pages, seededNow, skippedPageIds } = await listPages();

    return Response.json(
      {
        status: 'ok',
        checkedAt,
        redis: { connected: true, latencyMs },
        seed: {
          pageCount: pages.length,
          pageIds: pages.map((page) => page.id),
          seededNow,
          skippedPageIds,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    const errorCode: HealthErrorCode = isStorageError(error) ? error.code : 'UNKNOWN_ERROR';
    const message = error instanceof Error ? error.message : 'Unexpected health check failure';
    console.error('[health] check failed', { errorCode, message });

    return Response.json(
      { status: 'error', checkedAt, code: errorCode, message },
      { status: HTTP_STATUS_BY_ERROR_CODE[errorCode], headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
