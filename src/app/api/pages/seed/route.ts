import { jsonNoStore, jsonStorageError } from '@/lib/api-response';
import { resetSeedData } from '@/lib/storage';
import type { SeedPagesResponse } from '@/schemas/api';

/**
 * POST /api/pages/seed
 * 強制清空並寫入出廠示範頁面（Reset Demo Data）。
 */
export async function POST(): Promise<Response> {
  try {
    const pages = await resetSeedData();
    const payload: SeedPagesResponse = {
      pages,
      count: pages.length,
    };
    return jsonNoStore(payload);
  } catch (error) {
    return jsonStorageError(
      'api/pages/seed:POST',
      error,
      'Failed to reset demo data in Redis',
    );
  }
}
