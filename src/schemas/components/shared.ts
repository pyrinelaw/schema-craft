import { z } from 'zod';

/** 共用佔位圖片（確保所有出廠預設與兜底值均通過 HttpUrlSchema） */
export const DEFAULT_BANNER_IMAGE_URL =
  'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80';
export const DEFAULT_PRODUCT_IMAGE_URL =
  'https://images.unsplash.com/photo-1590874103328-eac38a683ce7?w=600&q=80';
export const DEFAULT_ENDS_AT = '2027-02-28T23:59:59.000Z';
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });

const SLUG_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const ANCHOR_HREF_PATTERN = /^#[a-zA-Z0-9_-]*$/;

export const ComponentIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(SLUG_ID_PATTERN, 'Component id must contain only letters, numbers, "_" or "-"')
  .describe('Unique component identifier within a page');

export const ItemIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(SLUG_ID_PATTERN, 'Item id must contain only letters, numbers, "_" or "-"')
  .describe('Unique item identifier within the component');

/** 僅允許 http:// 與 https://，阻擋 javascript:、data: 等危險協議 */
export const HttpUrlSchema = z.httpUrl({
  error: 'URL must be a valid http:// or https:// address',
});

/** 允許站內相對路徑（不含 // 協議相對網址）、頁面錨點或 http(s) 網址 */
export const ActionHrefSchema = z
  .string()
  .trim()
  .refine((value) => {
    if (ANCHOR_HREF_PATTERN.test(value)) return true;
    if (value.startsWith('/') && !value.startsWith('//')) return true;
    return HttpUrlSchema.safeParse(value).success;
  }, 'Link must be a relative path (/...), an anchor (#...), or an http(s):// URL');

export const TextAlignSchema = z.enum(['left', 'center']);

export const BaseProductItemSchema = z.object({
  id: ItemIdSchema,
  name: z.string().trim().min(1).max(80).describe('Product display name'),
  price: z.number().nonnegative().max(1_000_000).describe('Current selling price'),
  compareAtPrice: z
    .number()
    .nonnegative()
    .max(1_000_000)
    .nullable()
    .default(null)
    .describe('Optional original price shown as strikethrough when higher than price'),
  imageUrl: HttpUrlSchema.describe('Product thumbnail image URL (http or https)'),
});

export function hasValidCompareAtPrice(item: {
  price: number;
  compareAtPrice: number | null;
}): boolean {
  return item.compareAtPrice === null || item.compareAtPrice > item.price;
}

export const COMPARE_AT_PRICE_ERROR = {
  message: 'compareAtPrice must be greater than price when provided',
  path: ['compareAtPrice'] as PropertyKey[],
};

/** 檢查陣列內元素的 id 是否重複，並精準標記重複元素的路徑 */
export function addUniqueIdIssues<T extends { id: string }>(
  items: readonly T[],
  ctx: z.RefinementCtx,
  label: string,
): void {
  const seenIds = new Set<string>();
  items.forEach((item, index) => {
    if (seenIds.has(item.id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate ${label} id "${item.id}"`,
      });
    }
    seenIds.add(item.id);
  });
}
