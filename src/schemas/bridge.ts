import { z } from 'zod';
import { ComponentIdSchema } from './components/shared';
import { PageComponentsArraySchema, PageIdSchema, SourceModeSchema } from './page';

/**
 * ─────────────────────────────────────────────────────────────
 * 跨視窗通訊契約（Parent Studio <-> Preview Iframe Bridge）
 * ─────────────────────────────────────────────────────────────
 * 所有 `postMessage` 事件皆須附帶固定 `source` 與 `version` 信封欄位，
 * 過濾瀏覽器擴充套件或開發工具雜訊；接收端一律透過對應方向 Schema 的
 * `.safeParse()` 窄化型別後才允許更新狀態。
 */

export const BRIDGE_SOURCE = 'schemacraft-bridge' as const;
export const BRIDGE_VERSION = 1 as const;

function createBridgeMessageSchema<TType extends string, TPayload extends z.ZodType>(
  type: TType,
  payload: TPayload,
) {
  return z.object({
    source: z.literal(BRIDGE_SOURCE),
    version: z.literal(BRIDGE_VERSION),
    type: z.literal(type),
    payload,
  });
}

// ─── Parent Studio -> Preview Iframe ─────────────────────────

export const SyncSchemaMessageSchema = createBridgeMessageSchema(
  'SYNC_SCHEMA',
  z.object({
    pageId: PageIdSchema,
    sourceMode: SourceModeSchema,
    components: PageComponentsArraySchema,
    selectedComponentId: ComponentIdSchema.nullable(),
  }),
);

export const ParentToPreviewMessageSchema = z.discriminatedUnion('type', [SyncSchemaMessageSchema]);

// ─── Preview Iframe -> Parent Studio ─────────────────────────

export const PreviewReadyMessageSchema = createBridgeMessageSchema(
  'PREVIEW_READY',
  z.object({
    pageId: PageIdSchema,
  }),
);

export const SelectComponentMessageSchema = createBridgeMessageSchema(
  'SELECT_COMPONENT',
  z.object({
    componentId: ComponentIdSchema.nullable(),
  }),
);

export const HoverComponentMessageSchema = createBridgeMessageSchema(
  'HOVER_COMPONENT',
  z.object({
    componentId: ComponentIdSchema.nullable(),
  }),
);

export const ResizeHeightMessageSchema = createBridgeMessageSchema(
  'RESIZE_HEIGHT',
  z.object({
    height: z.number().int().nonnegative().max(50_000),
  }),
);

export const PreviewToParentMessageSchema = z.discriminatedUnion('type', [
  PreviewReadyMessageSchema,
  SelectComponentMessageSchema,
  HoverComponentMessageSchema,
  ResizeHeightMessageSchema,
]);

// ─── 全雙工總聯合協議 ────────────────────────────────────────

export const BridgeMessageSchema = z.discriminatedUnion('type', [
  SyncSchemaMessageSchema,
  PreviewReadyMessageSchema,
  SelectComponentMessageSchema,
  HoverComponentMessageSchema,
  ResizeHeightMessageSchema,
]);

export type SyncSchemaMessage = z.infer<typeof SyncSchemaMessageSchema>;
export type ParentToPreviewMessage = z.infer<typeof ParentToPreviewMessageSchema>;
export type PreviewReadyMessage = z.infer<typeof PreviewReadyMessageSchema>;
export type SelectComponentMessage = z.infer<typeof SelectComponentMessageSchema>;
export type HoverComponentMessage = z.infer<typeof HoverComponentMessageSchema>;
export type ResizeHeightMessage = z.infer<typeof ResizeHeightMessageSchema>;
export type PreviewToParentMessage = z.infer<typeof PreviewToParentMessageSchema>;
export type BridgeMessage = z.infer<typeof BridgeMessageSchema>;
