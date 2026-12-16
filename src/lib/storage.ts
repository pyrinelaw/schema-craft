import { Redis } from '@upstash/redis';
import { z } from 'zod';
import { DEFAULT_ENDS_AT } from '@/schemas/components/shared';
import { PageDocumentSchema, type PageDocument } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * Storage Service — Upstash Redis 持久化封裝
 * ─────────────────────────────────────────────────────────────
 * - 單一 Hash 存放所有頁面：field = pageId，value = PageDocument JSON
 * - 純持久化存儲：全檔禁止任何 TTL / EXPIRE 呼叫
 * - 寫入防線：所有寫入一律先經 `PageDocumentSchema.safeParse()`
 * - 讀取防線：Redis 中的髒數據不會穿透到上層，壞記錄記錄日誌並略過
 */

export const PAGES_HASH_KEY = 'schemacraft:pages:v1';
/** 單次 HTTP 請求超時（透過 AbortSignal 真正中斷底層 fetch） */
const REDIS_REQUEST_TIMEOUT_MS = 5_000;
/** 網路層失敗的重試次數（超時中斷不重試） */
const REDIS_MAX_RETRIES = 2;

// ─── 錯誤模型 ────────────────────────────────────────────────

export const STORAGE_ERROR_CODES = [
  'REDIS_CONFIG_MISSING',
  'REDIS_UNAVAILABLE',
  'REDIS_TIMEOUT',
  'VALIDATION_FAILED',
  'CORRUPTED_RECORD',
] as const;
export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

export function isStorageError(error: unknown): error is StorageError {
  return error instanceof StorageError;
}

// ─── Redis Client（延遲初始化 + 環境變數校驗）───────────────

const RedisEnvSchema = z.object({
  UPSTASH_REDIS_REST_URL: z.url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
});

let redisClient: Redis | null = null;

function getRedis(): Redis {
  if (redisClient) return redisClient;

  const envResult = RedisEnvSchema.safeParse({
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  });

  if (!envResult.success) {
    const missingKeys = envResult.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new StorageError(
      'REDIS_CONFIG_MISSING',
      `Upstash Redis env is missing or invalid: ${missingKeys}`,
    );
  }

  redisClient = new Redis({
    url: envResult.data.UPSTASH_REDIS_REST_URL,
    token: envResult.data.UPSTASH_REDIS_REST_TOKEN,
    // 每次請求建立新的超時 signal；以函式形式傳入時 Upstash 不會對中斷請求重試
    signal: () => AbortSignal.timeout(REDIS_REQUEST_TIMEOUT_MS),
    retry: {
      retries: REDIS_MAX_RETRIES,
      backoff: (retryCount) => Math.min(200 * 2 ** retryCount, 1_000),
    },
  });
  return redisClient;
}

function isAbortLikeError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

/**
 * 統一執行 Redis 命令，並把底層異常轉換為帶語義錯誤碼的 StorageError。
 */
async function runRedisCommand<T>(
  operationName: string,
  command: (redis: Redis) => Promise<T>,
): Promise<T> {
  const redis = getRedis();

  try {
    return await command(redis);
  } catch (error) {
    if (isStorageError(error)) throw error;
    if (isAbortLikeError(error)) {
      throw new StorageError(
        'REDIS_TIMEOUT',
        `Redis operation "${operationName}" timed out after ${REDIS_REQUEST_TIMEOUT_MS}ms`,
        { cause: error },
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new StorageError(
      'REDIS_UNAVAILABLE',
      `Redis operation "${operationName}" failed: ${reason}`,
      { cause: error },
    );
  }
}

// ─── 序列化 / 反序列化防線 ───────────────────────────────────

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

/**
 * Upstash 預設會自動 JSON 反序列化，因此原始值可能是字串或已解析物件，兩者皆需處理。
 */
function decodePageRecord(pageId: string, rawValue: unknown): PageDocument {
  let candidate: unknown = rawValue;

  if (typeof rawValue === 'string') {
    try {
      candidate = JSON.parse(rawValue);
    } catch (error) {
      throw new StorageError('CORRUPTED_RECORD', `Page "${pageId}" is not valid JSON`, {
        cause: error,
      });
    }
  }

  const result = PageDocumentSchema.safeParse(candidate);
  if (!result.success) {
    throw new StorageError(
      'CORRUPTED_RECORD',
      `Page "${pageId}" failed schema validation: ${formatZodIssues(result.error)}`,
      { cause: result.error },
    );
  }
  return result.data;
}

/** 寫入前的 Zod 防線：拒絕任何不合法的頁面結構入庫 */
function validatePageForWrite(input: unknown): PageDocument {
  const result = PageDocumentSchema.safeParse(input);
  if (!result.success) {
    throw new StorageError(
      'VALIDATION_FAILED',
      `[Zod Guardrail] Rejected invalid page document -> ${formatZodIssues(result.error)}`,
      { cause: result.error },
    );
  }
  return result.data;
}

// ─── Seed 演示數據 ───────────────────────────────────────────

/**
 * 出廠預設演示頁面：確保線上部署首次打開即有可預覽、可二次編輯的案例。
 * 寫入前同樣經過 `PageDocumentSchema` 校驗，確保出廠基準數據絕對合法。
 */
export const SEED_PAGES: readonly PageDocument[] = [
  {
    id: 'summer-flash-sale',
    title: '夏季限時大促主會場',
    status: 'published',
    updatedAt: '2026-12-10T03:00:00.000Z',
    draftComponents: [
      {
        id: 'cmp_banner_01',
        type: 'Banner',
        props: {
          title: 'SUMMER FLASH SALE',
          subtitle: '全場精選單品限時 5 折起，疊加滿減更優惠',
          imageUrl: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80',
          ctaText: '立即開搶',
          ctaHref: '#products',
          textAlign: 'center',
          endsAt: DEFAULT_ENDS_AT,
        },
      },
      {
        id: 'cmp_cat_01',
        type: 'CategoryNav',
        props: {
          title: '',
          categories: [
            { id: 'cat_1', label: '本週新品', href: '#new', icon: 'sparkles', imageUrl: null },
            { id: 'cat_2', label: '包袋配飾', href: '#bags', icon: 'shopping-bag', imageUrl: null },
            { id: 'cat_3', label: '太陽眼鏡', href: '#glasses', icon: 'glasses', imageUrl: null },
            { id: 'cat_4', label: '限時折扣', href: '#sale', icon: 'percent', imageUrl: null },
          ],
        },
      },
      {
        id: 'cmp_coupon_01',
        type: 'CouponList',
        props: {
          title: '領取限時優惠券',
          ctaText: '立即領取',
          coupons: [
            { id: 'cp_1', code: 'SUMMER20', discountText: '立減 $20', conditionText: '滿 $100 可用' },
            { id: 'cp_2', code: 'VIP50', discountText: '立減 $50', conditionText: '滿 $200 可用' },
            { id: 'cp_3', code: 'BEACH15', discountText: '全場 85 折', conditionText: '不限金額適用' },
          ],
        },
      },
      {
        id: 'cmp_flash_01',
        type: 'FlashSale',
        props: {
          title: '限時閃購專區',
          badgeText: 'FLASH SALE',
          endsAt: DEFAULT_ENDS_AT,
          claimedPercent: 62,
          ctaText: '立即搶購',
          ctaHref: '#flash',
          products: [
            {
              id: 'fs_1',
              name: '亞麻透氣襯衫',
              price: 49,
              compareAtPrice: 89,
              imageUrl: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=600&q=80',
            },
          ],
        },
      },
      {
        id: 'cmp_grid_01',
        type: 'ProductGrid',
        props: {
          title: '精選商品',
          columns: 2,
          ctaText: '加入購物車',
          items: [
            {
              id: 'prod_1',
              name: '草編度假托特包',
              price: 89,
              compareAtPrice: 119,
              imageUrl: 'https://images.unsplash.com/photo-1590874103328-eac38a683ce7?w=600&q=80',
              rating: 4.8,
              reviewCount: 37,
            },
            {
              id: 'prod_2',
              name: '復古偏光太陽眼鏡',
              price: 129,
              compareAtPrice: null,
              imageUrl: 'https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=600&q=80',
              rating: 4.9,
              reviewCount: 24,
            },
          ],
        },
      },
      {
        id: 'cmp_trust_01',
        type: 'FeatureHighlights',
        props: {
          items: [
            { id: 'fh_1', icon: 'truck', title: '全館滿額免運', description: '24 小時內快速出貨' },
            { id: 'fh_2', icon: 'rotate-ccw', title: '30 天安心退換', description: '鑑賞期內無憂退貨' },
            { id: 'fh_3', icon: 'shield-check', title: '100% 安全結帳', description: '全程加密保護' },
          ],
        },
      },
    ],
    publishedComponents: [
      {
        id: 'cmp_banner_01',
        type: 'Banner',
        props: {
          title: 'SUMMER FLASH SALE',
          subtitle: '全場精選單品限時 5 折起，疊加滿減更優惠',
          imageUrl: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80',
          ctaText: '立即開搶',
          ctaHref: '#products',
          textAlign: 'center',
          endsAt: null,
        },
      },
    ],
  },
  {
    id: 'new-arrival-lookbook',
    title: '早秋新品造型特輯（草稿）',
    status: 'draft',
    updatedAt: '2026-12-10T03:00:00.000Z',
    draftComponents: [
      {
        id: 'cmp_banner_02',
        type: 'Banner',
        props: {
          title: 'AUTUMN ESSENTIALS',
          subtitle: '極簡廓形與天然亞麻系列全新上市',
          imageUrl: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1200&q=80',
          ctaText: '探索新品',
          ctaHref: '#lookbook',
          textAlign: 'left',
          endsAt: null,
        },
      },
      {
        id: 'cmp_rich_01',
        type: 'RichText',
        props: {
          eyebrow: 'NEW ARRIVALS',
          title: '早秋輕旅膠囊系列 2026',
          body: '以柔韌亞麻與有機棉織就日常實穿單品，呈現低飽和極簡質感。',
          textAlign: 'center',
          primaryCtaText: '瀏覽全系列',
          primaryCtaHref: '#collection',
          secondaryCtaText: '查看搭配指南',
          secondaryCtaHref: '#guide',
        },
      },
      {
        id: 'cmp_timer_01',
        type: 'CountdownTimer',
        props: {
          title: '早鳥預購即將結束',
          subtitle: '預購期間享全系列 88 折禮遇',
          endsAt: DEFAULT_ENDS_AT,
          expiredText: '預購優惠已結束',
          showSeconds: true,
        },
      },
    ],
    publishedComponents: [],
  },
];

// ─── 公開 API ────────────────────────────────────────────────

/** 連通性檢查，返回往返延遲（毫秒） */
export async function pingRedis(): Promise<{ latencyMs: number }> {
  const startedAt = performance.now();
  await runRedisCommand('ping', (redis) => redis.ping());
  return { latencyMs: Math.round(performance.now() - startedAt) };
}

/**
 * 強制初始化 / 重置演示數據。
 * 使用 MULTI 交易保證 DEL + HSET 原子執行，避免中途失敗留下空 Hash。
 */
export async function resetSeedData(): Promise<PageDocument[]> {
  const validatedSeeds = SEED_PAGES.map((seed) => validatePageForWrite(seed));
  const seedPayload: Record<string, string> = Object.fromEntries(
    validatedSeeds.map((page) => [page.id, JSON.stringify(page)]),
  );

  await runRedisCommand('resetSeedData', (redis) =>
    redis.multi().del(PAGES_HASH_KEY).hset(PAGES_HASH_KEY, seedPayload).exec(),
  );

  return sortByUpdatedAtDesc(validatedSeeds);
}

export interface ListPagesResult {
  pages: PageDocument[];
  /** 本次呼叫是否因 Hash 為空而自動寫入 Seed */
  seededNow: boolean;
  /** 因格式損壞而被略過的頁面 ID */
  skippedPageIds: string[];
}

/** 獲取所有頁面（Hash 為空時自動 Seed），損壞記錄略過不拋錯 */
export async function listPages(): Promise<ListPagesResult> {
  const rawRecordMap = await runRedisCommand('listPages', (redis) =>
    redis.hgetall<Record<string, unknown>>(PAGES_HASH_KEY),
  );

  if (!rawRecordMap || Object.keys(rawRecordMap).length === 0) {
    const seededPages = await resetSeedData();
    return { pages: seededPages, seededNow: true, skippedPageIds: [] };
  }

  const pages: PageDocument[] = [];
  const skippedPageIds: string[] = [];

  for (const [pageId, rawValue] of Object.entries(rawRecordMap)) {
    try {
      pages.push(decodePageRecord(pageId, rawValue));
    } catch (error) {
      skippedPageIds.push(pageId);
      console.warn('[storage] skipped corrupted page record', {
        pageId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { pages: sortByUpdatedAtDesc(pages), seededNow: false, skippedPageIds };
}

/** 讀取單一頁面；不存在返回 null，資料損壞拋出 CORRUPTED_RECORD */
export async function getPageById(pageId: string): Promise<PageDocument | null> {
  const rawValue = await runRedisCommand('getPageById', (redis) =>
    redis.hget<unknown>(PAGES_HASH_KEY, pageId),
  );
  if (rawValue === null || rawValue === undefined) return null;
  return decodePageRecord(pageId, rawValue);
}

/** 保存 / 更新頁面（核心 Zod 寫入防線），自動刷新 updatedAt；不設置 TTL */
export async function savePage(input: unknown): Promise<PageDocument> {
  const validatedPage = validatePageForWrite(input);
  const pageToSave: PageDocument = { ...validatedPage, updatedAt: new Date().toISOString() };

  await runRedisCommand('savePage', (redis) =>
    redis.hset(PAGES_HASH_KEY, { [pageToSave.id]: JSON.stringify(pageToSave) }),
  );
  return pageToSave;
}

/** 刪除頁面，返回是否確實刪除了記錄 */
export async function deletePage(pageId: string): Promise<boolean> {
  const deletedCount = await runRedisCommand('deletePage', (redis) =>
    redis.hdel(PAGES_HASH_KEY, pageId),
  );
  return deletedCount > 0;
}

function sortByUpdatedAtDesc(pages: PageDocument[]): PageDocument[] {
  return [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
