import { z } from 'zod';
import { BannerComponentSchema } from './components/banner';
import { CategoryNavComponentSchema } from './components/category-nav';
import { CountdownTimerComponentSchema } from './components/countdown-timer';
import { CouponListComponentSchema } from './components/coupon-list';
import { FeatureHighlightsComponentSchema } from './components/feature-highlights';
import { FlashSaleComponentSchema } from './components/flash-sale';
import { ProductGridComponentSchema } from './components/product-grid';
import { RichTextComponentSchema } from './components/rich-text';
import { addUniqueIdIssues } from './components/shared';

/**
 * ─────────────────────────────────────────────────────────────
 * 頁面根協議（Page Document Contract）
 * ─────────────────────────────────────────────────────────────
 * 以 Zod 為單一真實來源，組合所有已註冊組件為強型別辨識聯合，
 * 作為 storage 層、API 邊界、AI 生成防線與跨視窗通訊的共用契約。
 */

/** 已註冊電商組件的辨識聯合（Discriminated Union on `type`） */
export const ComponentSchema = z.discriminatedUnion('type', [
  BannerComponentSchema,
  ProductGridComponentSchema,
  CouponListComponentSchema,
  FlashSaleComponentSchema,
  RichTextComponentSchema,
  CountdownTimerComponentSchema,
  CategoryNavComponentSchema,
  FeatureHighlightsComponentSchema,
]);
export type Component = z.infer<typeof ComponentSchema>;
export type ComponentType = Component['type'];

/** 頁面發布狀態 */
export const PAGE_STATUSES = ['draft', 'published'] as const;
export const PageStatusSchema = z.enum(PAGE_STATUSES);
export type PageStatus = z.infer<typeof PageStatusSchema>;

/** 畫布資料來源模式（與視口 previewMode 嚴格區分） */
export const SOURCE_MODES = ['draft', 'published'] as const;
export const SourceModeSchema = z.enum(SOURCE_MODES);
export type SourceMode = z.infer<typeof SourceModeSchema>;

/** 頁面 ID：URL-safe slug，直接用於 `/preview/[pageId]` 與 `/studio/[pageId]` 路由 */
export const PAGE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PageIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(PAGE_ID_PATTERN, 'pageId must be a lowercase kebab-case slug');

/** 頁面組件陣列：限制單頁上限並確保每個組件 id 唯一 */
export const PageComponentsArraySchema = z
  .array(ComponentSchema)
  .max(30)
  .superRefine((components, ctx) => addUniqueIdIssues(components, ctx, 'component'));

/** 頁面根文檔 */
export const PageDocumentSchema = z.object({
  id: PageIdSchema,
  title: z.string().trim().min(1).max(120).describe('Human-readable storefront page title'),
  status: PageStatusSchema.describe('Publication lifecycle status of the page'),
  updatedAt: z.iso.datetime().describe('Last modification timestamp in ISO 8601 format'),
  draftComponents: PageComponentsArraySchema.describe(
    'Ordered list of components currently edited in draft mode',
  ),
  publishedComponents: PageComponentsArraySchema.default([]).describe(
    'Locked snapshot of components published to storefront preview',
  ),
});
export type PageDocument = z.infer<typeof PageDocumentSchema>;
