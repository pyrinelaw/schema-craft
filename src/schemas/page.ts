import { z } from 'zod';

/**
 * ─────────────────────────────────────────────────────────────
 * 頁面根協議（Page Document Contract）
 * ─────────────────────────────────────────────────────────────
 * 定義頁面文檔的基礎骨架，作為 storage 層寫入防線的單一真實來源。
 * `ComponentNodeSchema` 目前以寬鬆 props 承載組件數據，後續將演進為基於
 * `z.discriminatedUnion('type', [...])` 的強型別組件聯合，
 * 對外導出名稱 `PageDocumentSchema` / `PageDocument` 保持穩定。
 */

/** 已註冊的電商組件類型（範圍紅線：嚴格限制 3 個） */
export const COMPONENT_TYPES = ['Banner', 'CouponList', 'ProductGrid'] as const;
export const ComponentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof ComponentTypeSchema>;

/** 頁面發布狀態 */
export const PAGE_STATUSES = ['draft', 'published'] as const;
export const PageStatusSchema = z.enum(PAGE_STATUSES);
export type PageStatus = z.infer<typeof PageStatusSchema>;

/** 頁面 ID：URL-safe slug，直接用於 `/preview/[pageId]` 與 `/studio/[pageId]` 路由 */
export const PAGE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PageIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(PAGE_ID_PATTERN, 'pageId must be a lowercase kebab-case slug');

/** 組件節點（props 暫以寬鬆結構承載，尚未做細粒度校驗） */
export const ComponentNodeSchema = z.object({
  id: z.string().min(1),
  type: ComponentTypeSchema,
  props: z.record(z.string(), z.unknown()),
});
export type ComponentNode = z.infer<typeof ComponentNodeSchema>;

/** 頁面根文檔 */
export const PageDocumentSchema = z.object({
  id: PageIdSchema,
  title: z.string().trim().min(1).max(120),
  status: PageStatusSchema,
  updatedAt: z.iso.datetime(),
  draftComponents: z.array(ComponentNodeSchema),
  publishedComponents: z.array(ComponentNodeSchema).default([]),
});
export type PageDocument = z.infer<typeof PageDocumentSchema>;
