import { z } from 'zod';
import {
  PageComponentsArraySchema,
  PageDocumentSchema,
  PageIdSchema,
  PageStatusSchema,
} from './page';

/**
 * ─────────────────────────────────────────────────────────────
 * Pages RESTful API Contracts
 * ─────────────────────────────────────────────────────────────
 * 前後端共用的 API 請求／回應 Zod 契約，確保跨邊界資料一律經 `safeParse()` 窄化。
 */

export const ValidationIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
  code: z.string().optional(),
});

export const ApiErrorResponseSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  issues: z.array(ValidationIssueSchema).optional(),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export const SaveDraftRequestSchema = z.object({
  id: PageIdSchema.optional(),
  title: PageDocumentSchema.shape.title,
  draftComponents: PageComponentsArraySchema,
  status: PageStatusSchema.optional(),
  updatedAt: z.iso.datetime().optional(),
  publishedComponents: PageComponentsArraySchema.optional(),
});
export type SaveDraftRequest = z.infer<typeof SaveDraftRequestSchema>;

export const PublishPageRequestSchema = z.object({
  id: PageIdSchema.optional(),
  title: PageDocumentSchema.shape.title,
  draftComponents: PageComponentsArraySchema,
});
export type PublishPageRequest = z.infer<typeof PublishPageRequestSchema>;

export const ListPagesResponseSchema = z.object({
  pages: z.array(PageDocumentSchema),
  total: z.number().int().nonnegative(),
  seededNow: z.boolean(),
  skippedPageIds: z.array(z.string()),
});
export type ListPagesResponse = z.infer<typeof ListPagesResponseSchema>;

export const SinglePageResponseSchema = z.object({
  page: PageDocumentSchema,
});
export type SinglePageResponse = z.infer<typeof SinglePageResponseSchema>;

export const DeletePageResponseSchema = z.object({
  deleted: z.literal(true),
  pageId: PageIdSchema,
});
export type DeletePageResponse = z.infer<typeof DeletePageResponseSchema>;

export const SeedPagesResponseSchema = z.object({
  pages: z.array(PageDocumentSchema),
  count: z.number().int().nonnegative(),
});
export type SeedPagesResponse = z.infer<typeof SeedPagesResponseSchema>;
