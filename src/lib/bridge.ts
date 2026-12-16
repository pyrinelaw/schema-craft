import {
  BRIDGE_SOURCE,
  BRIDGE_VERSION,
  ParentToPreviewMessageSchema,
  PreviewToParentMessageSchema,
  type HoverComponentMessage,
  type ParentToPreviewMessage,
  type PreviewReadyMessage,
  type PreviewToParentMessage,
  type ResizeHeightMessage,
  type SelectComponentMessage,
  type SyncSchemaMessage,
} from '@/schemas/bridge';
import type { Component, SourceMode } from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * 跨視窗通訊橋接層（Origin 隔離 + Zod 雙向窄化）
 * ─────────────────────────────────────────────────────────────
 * 集中封裝 postMessage 收發與防禦性過濾邏輯，確保 UI 元件
 * 不直接接觸原始 MessageEvent 解析或跨源風險。
 */

export function getSameOriginTarget(): string | null {
  if (typeof window === 'undefined') return null;
  const { origin } = window.location;
  if (!origin || origin === 'null') return null;
  return origin;
}

export function sendBridgeMessage(
  targetWindow: Window | null | undefined,
  message: ParentToPreviewMessage | PreviewToParentMessage,
  targetOrigin?: string | null,
): boolean {
  if (!targetWindow) return false;
  const resolvedOrigin = targetOrigin ?? getSameOriginTarget();
  if (!resolvedOrigin) return false;

  try {
    targetWindow.postMessage(message, resolvedOrigin);
    return true;
  } catch (error) {
    console.warn('[bridge] failed to postMessage', {
      type: message.type,
      reason: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export function parseParentToPreviewEvent(
  event: Pick<MessageEvent<unknown>, 'origin' | 'data'>,
  expectedOrigin?: string | null,
): ParentToPreviewMessage | null {
  const allowedOrigin = expectedOrigin ?? getSameOriginTarget();
  if (!allowedOrigin || event.origin !== allowedOrigin) {
    return null;
  }

  const parsed = ParentToPreviewMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}

export function parsePreviewToParentEvent(
  event: Pick<MessageEvent<unknown>, 'origin' | 'source' | 'data'>,
  options?: {
    readonly expectedOrigin?: string | null;
    readonly expectedSourceWindow?: Window | null;
  },
): PreviewToParentMessage | null {
  const allowedOrigin = options?.expectedOrigin ?? getSameOriginTarget();
  if (!allowedOrigin || event.origin !== allowedOrigin) {
    return null;
  }

  if (options?.expectedSourceWindow && event.source !== options.expectedSourceWindow) {
    return null;
  }

  const parsed = PreviewToParentMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}

// ─── 訊息建構函式 ────────────────────────────────────────────

export function createSyncSchemaMessage(payload: {
  readonly pageId: string;
  readonly sourceMode: SourceMode;
  readonly components: Component[];
  readonly selectedComponentId: string | null;
}): SyncSchemaMessage {
  return {
    source: BRIDGE_SOURCE,
    version: BRIDGE_VERSION,
    type: 'SYNC_SCHEMA',
    payload: {
      pageId: payload.pageId,
      sourceMode: payload.sourceMode,
      components: payload.components,
      selectedComponentId: payload.selectedComponentId,
    },
  };
}

export function createPreviewReadyMessage(pageId: string): PreviewReadyMessage {
  return {
    source: BRIDGE_SOURCE,
    version: BRIDGE_VERSION,
    type: 'PREVIEW_READY',
    payload: { pageId },
  };
}

export function createSelectComponentMessage(componentId: string | null): SelectComponentMessage {
  return {
    source: BRIDGE_SOURCE,
    version: BRIDGE_VERSION,
    type: 'SELECT_COMPONENT',
    payload: { componentId },
  };
}

export function createHoverComponentMessage(componentId: string | null): HoverComponentMessage {
  return {
    source: BRIDGE_SOURCE,
    version: BRIDGE_VERSION,
    type: 'HOVER_COMPONENT',
    payload: { componentId },
  };
}

export function createResizeHeightMessage(height: number): ResizeHeightMessage {
  const normalizedHeight = Math.min(50_000, Math.max(0, Math.round(height)));
  return {
    source: BRIDGE_SOURCE,
    version: BRIDGE_VERSION,
    type: 'RESIZE_HEIGHT',
    payload: { height: normalizedHeight },
  };
}
