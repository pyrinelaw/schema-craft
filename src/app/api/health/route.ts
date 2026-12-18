import { connection } from 'next/server';
import { jsonNoStore, resolveStorageErrorInfo } from '@/lib/api-response';
import { listPages, pingRedis } from '@/lib/storage';

/**
 * GET /api/health
 * 驗證 Upstash Redis 連通性，並確保 Seed 數據已寫入且可讀回。
 *
 * 註：專案啟用 Cache Components，不支援 `dynamic` / `runtime` 段落配置，
 * 改以 `await connection()` 明確聲明此端點必須在請求時執行，禁止被預渲染快取。
 */
export async function GET(): Promise<Response> {
  await connection();
  const checkedAt = new Date().toISOString();

  try {
    const { latencyMs } = await pingRedis();
    const { pages, seededNow, skippedPageIds } = await listPages();

    return jsonNoStore({
      status: 'ok',
      checkedAt,
      redis: { connected: true, latencyMs },
      seed: {
        pageCount: pages.length,
        pageIds: pages.map((page) => page.id),
        seededNow,
        skippedPageIds,
      },
    });
  } catch (error) {
    const { code, message, status } = resolveStorageErrorInfo(
      error,
      'Unexpected health check failure',
    );
    console.error('[health] check failed', { errorCode: code, message });

    return jsonNoStore({ status: 'error', checkedAt, code, message }, status);
  }
}
