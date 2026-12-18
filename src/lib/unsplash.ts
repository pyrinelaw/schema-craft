import { z } from 'zod';
import {
  DEFAULT_BANNER_IMAGE_URL,
  DEFAULT_PRODUCT_IMAGE_URL,
  HttpUrlSchema,
} from '@/schemas/components/shared';

/**
 * ─────────────────────────────────────────────────────────────
 * Unsplash Storefront Asset Search
 * ─────────────────────────────────────────────────────────────
 * 依使用者的活動需求提示詞，向 Unsplash API 即時檢索高畫質 Banner 與商品圖片。
 * - 嚴格只使用 `UNSPLASH_ACCESS_KEY`（`Authorization: Client-ID`），絕不暴露至前端
 * - 內建中英電商關鍵字擷取、`AbortController` 3 秒超時與 `Zod safeParse()` 防線
 * - 任何缺失 Key、限流、超時或無結果情境，皆自動降級至已驗證預設圖池，絕不阻塞頁面生成
 */

const UNSPLASH_SEARCH_ENDPOINT = 'https://api.unsplash.com/search/photos';
const UNSPLASH_TIMEOUT_MS = 3_000;

export type PromptImageCandidate = {
  readonly url: string;
  readonly alt: string;
};

export type ResolvedStorefrontAssets = {
  readonly source: 'unsplash' | 'fallback';
  readonly query: string;
  readonly bannerImages: readonly PromptImageCandidate[];
  readonly productImages: readonly PromptImageCandidate[];
};

const FALLBACK_BANNER_IMAGES: readonly PromptImageCandidate[] = [
  { url: DEFAULT_BANNER_IMAGE_URL, alt: 'bright summer coastal promotional scene' },
  {
    url: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1200&q=80',
    alt: 'modern retail boutique apparel storefront',
  },
];

const FALLBACK_PRODUCT_IMAGES: readonly PromptImageCandidate[] = [
  { url: DEFAULT_PRODUCT_IMAGE_URL, alt: 'woven minimalist tote bag product shot' },
  {
    url: 'https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=600&q=80',
    alt: 'classic polarized sunglasses on clean background',
  },
  {
    url: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=600&q=80',
    alt: 'minimalist cotton apparel t-shirt',
  },
  {
    url: 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=600&q=80',
    alt: 'minimal leather crossbody fashion bag',
  },
];

const UnsplashPhotoSchema = z.object({
  id: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  alt_description: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  urls: z.object({
    raw: z.string(),
    regular: z.string().optional(),
    small: z.string().optional(),
  }),
});

const UnsplashSearchResponseSchema = z.object({
  results: z.array(UnsplashPhotoSchema),
});

const KEYWORD_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/運動鞋|运动鞋|球鞋|跑鞋|慢跑|sneaker|shoe|footwear|trainer/i, 'sneakers running shoes'],
  [/護膚|护肤|美妝|美妆|保養|保养|精華|精华|面霜|彩妝|彩妆|skincare|cosmetic|beauty|serum/i, 'skincare serum bottle'],
  [/服飾|服饰|服裝|服装|穿搭|衣|裙|襯衫|衬衫|外套|apparel|fashion|clothing|lookbook/i, 'minimalist fashion apparel'],
  [/包|袋|皮包|背包|bag|tote|backpack|handbag/i, 'minimalist fashion bag'],
  [/手錶|手表|腕錶|腕表|錶|watch/i, 'minimalist wristwatch'],
  [/眼鏡|眼镜|墨鏡|墨镜|sunglass|eyewear/i, 'fashion sunglasses'],
  [/耳機|耳机|數碼|数码|科技|音響|音响|筆電|电脑|headphone|tech|gadget|audio|laptop/i, 'minimalist tech gadget'],
  [/家居|香氛|蠟燭|蜡烛|home|decor|candle|furniture/i, 'minimalist interior decor'],
  [/咖啡|茶|飲品|饮品|零食|coffee|tea|drink|food/i, 'artisan coffee cup'],
  [/夏日|夏季|海灘|海滩|度假|summer|beach/i, 'summer sunlight'],
  [/早秋|秋季|秋冬|autumn|fall/i, 'autumn warm aesthetic'],
  [/黑五|雙十一|双十一|閃購|闪购|特賣|特卖|促銷|促销|優惠|优惠|black friday|flash sale|sale/i, 'modern retail shopping'],
];

const ENGLISH_STOP_WORDS = new Set([
  'create',
  'generate',
  'build',
  'make',
  'design',
  'page',
  'storefront',
  'landing',
  'campaign',
  'promo',
  'promotion',
  'sale',
  'minimalist',
  'new',
  'arrival',
  'arrivals',
  'with',
  'for',
  'and',
  'the',
]);

export function extractUnsplashSearchQuery(prompt: string): string {
  const tokens: string[] = [];

  for (const [pattern, keyword] of KEYWORD_RULES) {
    if (pattern.test(prompt)) {
      tokens.push(keyword);
    }
  }

  const asciiWords = prompt.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  for (const word of asciiWords) {
    if (!ENGLISH_STOP_WORDS.has(word)) {
      tokens.push(word);
    }
  }

  const deduped = Array.from(new Set(tokens.join(' ').split(/\s+/).filter(Boolean)));
  if (deduped.length === 0) {
    return 'modern ecommerce product lifestyle';
  }
  return deduped.slice(0, 5).join(' ');
}

function buildSizedUnsplashUrl(rawUrl: string, targetWidth: number): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.hostname !== 'images.unsplash.com') {
      return null;
    }
    url.searchParams.set('w', String(targetWidth));
    url.searchParams.set('auto', 'format');
    url.searchParams.set('fit', 'crop');
    url.searchParams.set('q', '80');

    const parsed = HttpUrlSchema.safeParse(url.toString());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function formatPhotoAlt(photo: z.infer<typeof UnsplashPhotoSchema>): string {
  const text = (photo.alt_description ?? photo.description ?? 'ecommerce product photo')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 60);
}

export function buildFallbackAssets(query = ''): ResolvedStorefrontAssets {
  return {
    source: 'fallback',
    query,
    bannerImages: FALLBACK_BANNER_IMAGES,
    productImages: FALLBACK_PRODUCT_IMAGES,
  };
}

export async function resolveStorefrontAssets(
  prompt: string,
  options?: { readonly signal?: AbortSignal },
): Promise<ResolvedStorefrontAssets> {
  const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
  const query = extractUnsplashSearchQuery(prompt);

  if (!accessKey) {
    return buildFallbackAssets(query);
  }

  const timeoutSignal = AbortSignal.timeout(UNSPLASH_TIMEOUT_MS);
  const combinedSignal = options?.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  try {
    const requestUrl = new URL(UNSPLASH_SEARCH_ENDPOINT);
    requestUrl.searchParams.set('query', query);
    requestUrl.searchParams.set('per_page', '12');
    requestUrl.searchParams.set('content_filter', 'high');

    const response = await fetch(requestUrl.toString(), {
      method: 'GET',
      signal: combinedSignal,
      headers: {
        Authorization: `Client-ID ${accessKey}`,
        'Accept-Version': 'v1',
      },
    });

    if (!response.ok) {
      console.warn('[unsplash] search returned non-ok status', {
        status: response.status,
        query,
      });
      return buildFallbackAssets(query);
    }

    const rawBody: unknown = await response.json();
    const parsed = UnsplashSearchResponseSchema.safeParse(rawBody);
    if (!parsed.success || parsed.data.results.length === 0) {
      return buildFallbackAssets(query);
    }

    const photos = parsed.data.results;
    const landscapePhotos = photos.filter((item) => item.width >= item.height);
    const bannerSource = landscapePhotos.length > 0 ? landscapePhotos : photos;

    const bannerImages: PromptImageCandidate[] = [];
    const usedBannerPhotoIds = new Set<string>();

    for (const photo of bannerSource) {
      if (bannerImages.length >= 3) break;
      const bannerUrl = buildSizedUnsplashUrl(photo.urls.raw, 1200);
      if (!bannerUrl) continue;
      bannerImages.push({ url: bannerUrl, alt: formatPhotoAlt(photo) });
      usedBannerPhotoIds.add(photo.id);
    }

    // 商品圖優先挑未當成 Banner 的照片，數量不足再由其餘搜尋結果補齊
    const preferredProductPhotos = [
      ...photos.filter((item) => !usedBannerPhotoIds.has(item.id)),
      ...photos.filter((item) => usedBannerPhotoIds.has(item.id)),
    ];

    const productImages: PromptImageCandidate[] = [];
    for (const photo of preferredProductPhotos) {
      if (productImages.length >= 6) break;
      const productUrl = buildSizedUnsplashUrl(photo.urls.raw, 600);
      if (!productUrl) continue;
      productImages.push({ url: productUrl, alt: formatPhotoAlt(photo) });
    }

    if (bannerImages.length === 0 || productImages.length === 0) {
      return buildFallbackAssets(query);
    }

    return {
      source: 'unsplash',
      query,
      bannerImages,
      productImages,
    };
  } catch (error) {
    if (!options?.signal?.aborted) {
      console.warn('[unsplash] image resolution fell back to defaults', {
        query,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    return buildFallbackAssets(query);
  }
}
