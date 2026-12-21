'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Monitor, MousePointerClick, RotateCw, Smartphone, Wifi } from 'lucide-react';
import { z } from 'zod';
import {
  createSyncSchemaMessage,
  parsePreviewToParentEvent,
  sendBridgeMessage,
} from '@/lib/bridge';
import type { Component, SourceMode } from '@/schemas/page';

/** 視口預覽模式（與資料來源 sourceMode 嚴格區分） */
export const PREVIEW_MODES = ['mobile', 'desktop'] as const;
export const PreviewModeSchema = z.enum(PREVIEW_MODES);
export type PreviewMode = z.infer<typeof PreviewModeSchema>;

export type PreviewCanvasProps = {
  readonly pageId: string;
  readonly sourceMode: SourceMode;
  readonly components: readonly Component[];
  readonly selectedComponentId?: string | null;
  readonly previewMode?: PreviewMode;
  readonly defaultPreviewMode?: PreviewMode;
  readonly onPreviewModeChange?: (mode: PreviewMode) => void;
  readonly onSelectComponent?: (componentId: string | null) => void;
  readonly onHoverComponent?: (componentId: string | null) => void;
};

/**
 * 工作台中央預覽畫布：
 * - 透過獨立 `<iframe src="/preview/[pageId]">` 實現 CSS 與視口物理隔離。
 * - 提供 `mobile (375px)` / `desktop` 視口切換器，並透過 `BridgeMessageSchema`
 *   與子視窗進行毫秒級無重載同步及點擊／懸停選取回傳。
 */
export function PreviewCanvas({
  pageId,
  sourceMode,
  components,
  selectedComponentId = null,
  previewMode: controlledPreviewMode,
  defaultPreviewMode = 'mobile',
  onPreviewModeChange,
  onSelectComponent,
  onHoverComponent,
}: PreviewCanvasProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [uncontrolledPreviewMode, setUncontrolledPreviewMode] =
    useState<PreviewMode>(defaultPreviewMode);
  const [initialFrameSource] = useState<SourceMode>(() => sourceMode);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFrameReady, setIsFrameReady] = useState(false);
  const [hoveredComponentId, setHoveredComponentId] = useState<string | null>(null);
  const [frameContentHeight, setFrameContentHeight] = useState<number>(640);

  const previewMode = controlledPreviewMode ?? uncontrolledPreviewMode;
  const iframeSrc = `/preview/${encodeURIComponent(pageId)}?source=${initialFrameSource}`;

  const handlePreviewModeChange = (nextMode: PreviewMode) => {
    if (controlledPreviewMode === undefined) {
      setUncontrolledPreviewMode(nextMode);
    }
    onPreviewModeChange?.(nextMode);
  };

  const pushSchemaToIframe = useCallback(() => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return false;

    return sendBridgeMessage(
      targetWindow,
      createSyncSchemaMessage({
        pageId,
        sourceMode,
        components: [...components],
        selectedComponentId,
      }),
    );
  }, [pageId, sourceMode, components, selectedComponentId]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent<unknown>) => {
      const iframeWindow = iframeRef.current?.contentWindow;
      const message = parsePreviewToParentEvent(event, {
        expectedSourceWindow: iframeWindow,
      });
      if (!message) return;

      switch (message.type) {
        case 'PREVIEW_READY':
          if (message.payload.pageId !== pageId) return;
          setIsFrameReady(true);
          pushSchemaToIframe();
          break;
        case 'SELECT_COMPONENT':
          onSelectComponent?.(message.payload.componentId);
          break;
        case 'HOVER_COMPONENT':
          setHoveredComponentId(message.payload.componentId);
          onHoverComponent?.(message.payload.componentId);
          break;
        case 'RESIZE_HEIGHT':
          setFrameContentHeight(message.payload.height);
          break;
        default: {
          const exhaustiveCheck: never = message;
          return exhaustiveCheck;
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [pageId, pushSchemaToIframe, onSelectComponent, onHoverComponent]);

  useEffect(() => {
    if (!isFrameReady) return;
    pushSchemaToIframe();
  }, [isFrameReady, pushSchemaToIframe]);

  const handleRefresh = () => {
    setIsFrameReady(false);
    setHoveredComponentId(null);
    setReloadNonce((prev) => prev + 1);
  };

  const handleIframeLoad = () => {
    setIsFrameReady(true);
    pushSchemaToIframe();
  };

  return (
    <section
      aria-label="Preview Canvas"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50"
    >
      {/* 頂部工具列 */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-semibold tracking-tight text-zinc-900">Live Preview</span>
          <span
            data-bridge-status={isFrameReady ? 'connected' : 'connecting'}
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isFrameReady
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
            }`}
          >
            <Wifi className="size-3" aria-hidden />
            {isFrameReady ? 'Bridge Connected' : 'Connecting...'}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            title="Reload preview iframe"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            <RotateCw className="size-3" aria-hidden />
            Refresh
          </button>
        </div>

        <div
          role="group"
          aria-label="Preview viewport mode"
          className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5"
        >
          <button
            type="button"
            aria-pressed={previewMode === 'mobile'}
            onClick={() => handlePreviewModeChange('mobile')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              previewMode === 'mobile'
                ? 'bg-white text-zinc-900 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Smartphone className="size-3.5" aria-hidden />
            Mobile 375px
          </button>
          <button
            type="button"
            aria-pressed={previewMode === 'desktop'}
            onClick={() => handlePreviewModeChange('desktop')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              previewMode === 'desktop'
                ? 'bg-white text-zinc-900 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Monitor className="size-3.5" aria-hidden />
            Desktop
          </button>
        </div>
      </header>

      {/* 隔離預覽畫布區 */}
      <div className="scrollbar-none flex-1 overflow-auto p-4 sm:p-6">
        <div
          className={`mx-auto transition-[width] duration-200 ${
            previewMode === 'mobile'
              ? 'w-[375px] max-w-full overflow-hidden rounded-[2rem] bg-white shadow-lg ring-[6px] ring-zinc-900'
              : 'w-full overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs'
          }`}
        >
          {previewMode === 'mobile' ? (
            <div className="flex h-5 items-center justify-center border-b border-zinc-100 bg-white">
              <span className="h-1 w-14 rounded-full bg-zinc-200" aria-hidden />
            </div>
          ) : null}

          <iframe
            key={`${pageId}-${reloadNonce}`}
            ref={iframeRef}
            src={iframeSrc}
            title={`SchemaCraft preview for ${pageId}`}
            onLoad={handleIframeLoad}
            className={`block w-full border-0 bg-white ${
              previewMode === 'mobile' ? 'h-[660px]' : 'min-h-[580px]'
            }`}
            style={
              previewMode === 'desktop'
                ? { height: `${Math.max(580, frameContentHeight)}px` }
                : undefined
            }
          />
        </div>
      </div>

      {/* 底部狀態列：嚴格區分 preview_mode 與 sourceMode */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-white px-3.5 py-2 text-[11px] text-zinc-600">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-zinc-700">
            preview_mode:{' '}
            <strong className="font-semibold text-zinc-900">
              {previewMode === 'mobile' ? 'mobile (375px)' : 'desktop'}
            </strong>
          </span>
          <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-zinc-700">
            sourceMode: <strong className="font-semibold text-zinc-900">{sourceMode}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 font-mono text-indigo-700">
            <MousePointerClick className="size-3" aria-hidden />
            selected:{' '}
            <strong className="font-semibold">
              {selectedComponentId ?? 'none'}
            </strong>
          </span>
          {hoveredComponentId ? (
            <span className="hidden rounded bg-zinc-100 px-2 py-0.5 font-mono text-zinc-600 sm:inline">
              hover: {hoveredComponentId}
            </span>
          ) : null}
        </div>

        <span className="text-zinc-400">Rendered via ComponentRenderer</span>
      </footer>
    </section>
  );
}
