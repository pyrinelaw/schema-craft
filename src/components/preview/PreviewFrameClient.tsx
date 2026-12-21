'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PageComponentsRenderer } from '@/components/renderer/ComponentRenderer';
import {
  createHoverComponentMessage,
  createPreviewReadyMessage,
  createResizeHeightMessage,
  createSelectComponentMessage,
  parseParentToPreviewEvent,
  sendBridgeMessage,
} from '@/lib/bridge';
import type { Component, SourceMode } from '@/schemas/page';

const noopSubscribe = () => () => {};

function useIsEmbeddedFrame(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => window.parent !== window,
    () => false,
  );
}

export type PreviewFrameClientProps = {
  readonly pageId: string;
  readonly initialSourceMode: SourceMode;
  readonly initialComponents: readonly Component[];
};

/**
 * `/preview/[pageId]` 的客戶端沙盒容器：
 * - 獨立訪問（`!isEmbedded`）：維持純淨電商預覽，保留連結跳轉與互動。
 * - 嵌入工作台（`isEmbedded`）：接收父視窗 `SYNC_SCHEMA` 毫秒同步重繪，
 *   阻擋組件內連結誤觸跳離沙盒，並回傳 `SELECT_COMPONENT` / `HOVER_COMPONENT` / `RESIZE_HEIGHT`。
 */
export function PreviewFrameClient({
  pageId,
  initialSourceMode,
  initialComponents,
}: PreviewFrameClientProps) {
  const isEmbedded = useIsEmbeddedFrame();
  const mainRef = useRef<HTMLElement | null>(null);
  const lastReportedHeightRef = useRef<number>(-1);

  const [sourceMode, setSourceMode] = useState<SourceMode>(initialSourceMode);
  const [components, setComponents] = useState<readonly Component[]>(initialComponents);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [hoveredComponentId, setHoveredComponentId] = useState<string | null>(null);

  useEffect(() => {
    if (!isEmbedded) return;

    const handleMessage = (event: MessageEvent<unknown>) => {
      const message = parseParentToPreviewEvent(event);
      if (!message) return;

      if (message.type === 'SYNC_SCHEMA') {
        if (message.payload.pageId !== pageId) return;
        setSourceMode(message.payload.sourceMode);
        setComponents(message.payload.components);
        setSelectedComponentId(message.payload.selectedComponentId);
      }
    };

    window.addEventListener('message', handleMessage);
    sendBridgeMessage(window.parent, createPreviewReadyMessage(pageId));

    const target = mainRef.current;
    if (!target || typeof ResizeObserver === 'undefined') {
      return () => {
        window.removeEventListener('message', handleMessage);
      };
    }

    const reportHeight = () => {
      const measuredHeight = Math.ceil(target.getBoundingClientRect().height);
      if (measuredHeight === lastReportedHeightRef.current) return;
      lastReportedHeightRef.current = measuredHeight;
      sendBridgeMessage(window.parent, createResizeHeightMessage(measuredHeight));
    };

    reportHeight();
    const observer = new ResizeObserver(() => {
      reportHeight();
    });
    observer.observe(target);

    return () => {
      observer.disconnect();
      window.removeEventListener('message', handleMessage);
    };
  }, [isEmbedded, pageId]);

  const handleSelectComponent = useCallback(
    (componentId: string | null) => {
      if (!isEmbedded) return;
      setSelectedComponentId(componentId);
      sendBridgeMessage(window.parent, createSelectComponentMessage(componentId));
    },
    [isEmbedded],
  );

  const handleHoverComponent = useCallback(
    (componentId: string | null) => {
      if (!isEmbedded) return;
      setHoveredComponentId(componentId);
      sendBridgeMessage(window.parent, createHoverComponentMessage(componentId));
    },
    [isEmbedded],
  );

  const handleClickCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (!isEmbedded) return;
      if (event.target instanceof Element && event.target.closest('a') !== null) {
        event.preventDefault();
      }
    },
    [isEmbedded],
  );

  return (
    <main
      ref={mainRef}
      data-preview-page-id={pageId}
      data-source-mode={sourceMode}
      data-embedded={isEmbedded ? 'true' : 'false'}
      onClickCapture={handleClickCapture}
      onClick={isEmbedded ? () => handleSelectComponent(null) : undefined}
      className="mx-auto w-full max-w-5xl px-3 pt-5 pb-10 sm:px-6 sm:pt-8 sm:pb-[52px]"
    >
      <PageComponentsRenderer
        components={components}
        selectedComponentId={isEmbedded ? selectedComponentId : null}
        hoveredComponentId={isEmbedded ? hoveredComponentId : null}
        onSelectComponent={isEmbedded ? handleSelectComponent : undefined}
        onHoverComponent={isEmbedded ? handleHoverComponent : undefined}
      />
    </main>
  );
}
