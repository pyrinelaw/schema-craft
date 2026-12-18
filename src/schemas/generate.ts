import { z } from 'zod';
import { JsonPatchArraySchema } from '@/lib/patch';
import { ValidationIssueSchema } from '@/schemas/api';
import {
  ComponentSchema,
  PageComponentsArraySchema,
  PageDocumentSchema,
  PageIdSchema,
} from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * AI Streaming Generation Contracts
 * ─────────────────────────────────────────────────────────────
 * 定義 `/api/generate` 的請求驗證與 NDJSON 漸進式串流事件協議，
 * 前後端共用此單一契約並強制透過 `safeParse()` 窄化。
 */

export const GUARDRAIL_VALIDATION_STATUSES = [
  'first_pass',
  'repaired',
  'partial_fallback',
] as const;
export const GuardrailValidationStatusSchema = z.enum(GUARDRAIL_VALIDATION_STATUSES);
export type GuardrailValidationStatus = z.infer<typeof GuardrailValidationStatusSchema>;

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export const GeneratePageRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(2, 'Prompt must be at least 2 characters')
    .max(2000, 'Prompt cannot exceed 2000 characters'),
  pageId: PageIdSchema.optional(),
  currentTitle: z.string().trim().max(120).optional(),
});
export type GeneratePageRequest = z.infer<typeof GeneratePageRequestSchema>;

export const GeneratedPagePayloadSchema = z.object({
  title: PageDocumentSchema.shape.title.optional(),
  components: PageComponentsArraySchema.min(1, 'At least one component is required'),
});
export type GeneratedPagePayload = z.infer<typeof GeneratedPagePayloadSchema>;

export const GenerateStreamStartEventSchema = z.object({
  type: z.literal('start'),
  model: z.string(),
  startedAt: z.string(),
});

export const GenerateStreamPartialEventSchema = z.object({
  type: z.literal('partial'),
  title: z.string().optional(),
  components: z.array(ComponentSchema),
  pendingType: z.string().optional(),
  validCount: z.number().int().nonnegative(),
});

export const GenerateStreamRepairingEventSchema = z.object({
  type: z.literal('repairing'),
  attempt: z.number().int().min(1).max(2),
  maxAttempts: z.number().int().min(1).max(2),
  issues: z.array(ValidationIssueSchema),
});

export const GenerateStreamDoneEventSchema = z.object({
  type: z.literal('done'),
  title: z.string().optional(),
  components: PageComponentsArraySchema.min(1),
  validCount: z.number().int().nonnegative(),
  droppedCount: z.number().int().nonnegative(),
  validationStatus: GuardrailValidationStatusSchema,
  repairAttempts: z.number().int().min(0).max(2),
  repairedFromIssues: z.array(ValidationIssueSchema).optional(),
  issues: z.array(ValidationIssueSchema).optional(),
  ttftMs: z.number().int().nonnegative().nullable(),
  latencyMs: z.number().int().nonnegative(),
  usage: TokenUsageSchema.optional(),
});

export const GenerateStreamErrorEventSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  code: z.string().optional(),
  issues: z.array(ValidationIssueSchema).optional(),
});

export const GenerateStreamEventSchema = z.discriminatedUnion('type', [
  GenerateStreamStartEventSchema,
  GenerateStreamPartialEventSchema,
  GenerateStreamRepairingEventSchema,
  GenerateStreamDoneEventSchema,
  GenerateStreamErrorEventSchema,
]);

export type GenerateStreamEvent = z.infer<typeof GenerateStreamEventSchema>;

export const GenerateComponentPatchRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(2, 'Prompt must be at least 2 characters')
    .max(1000, 'Prompt cannot exceed 1000 characters'),
  targetIndex: z.number().int().nonnegative().max(29),
  component: ComponentSchema,
});
export type GenerateComponentPatchRequest = z.infer<
  typeof GenerateComponentPatchRequestSchema
>;

export const GenerateComponentPatchResponseSchema = z.object({
  model: z.string(),
  componentId: z.string(),
  componentType: z.string(),
  targetIndex: z.number().int().nonnegative(),
  patch: JsonPatchArraySchema.min(1),
  repairAttempts: z.number().int().min(0).max(2),
  repairedFromIssues: z.array(ValidationIssueSchema).optional(),
  latencyMs: z.number().int().nonnegative(),
  usage: TokenUsageSchema.optional(),
});
export type GenerateComponentPatchResponse = z.infer<
  typeof GenerateComponentPatchResponseSchema
>;
