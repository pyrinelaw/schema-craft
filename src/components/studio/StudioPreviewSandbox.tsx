'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, ExternalLink, Layers, Sparkles } from 'lucide-react';
import { BrandLogoMark } from '@/components/BrandLogo';
import { PreviewCanvas } from '@/components/studio/PreviewCanvas';
import type { Component, PageDocument, SourceMode } from '@/schemas/page';

export type StudioPreviewSandboxProps = {
  readonly initialPage: PageDocument;
};

function updateComponentTitle(component: Component, nextTitle: string): Component {
  switch (component.type) {
    case 'FeatureHighlights':
      return component;
    case 'Banner':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'ProductGrid':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'CouponList':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'FlashSale':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'RichText':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'CountdownTimer':
      return { ...component, props: { ...component.props, title: nextTitle } };
    case 'CategoryNav':
      return { ...component, props: { ...component.props, title: nextTitle } };
    default: {
      const exhaustiveCheck: never = component;
      return exhaustiveCheck;
    }
  }
}

/**
 * 極簡工作台預覽測試殼層（用於驗證雙向橋接）：
 * 僅掛載 PreviewCanvas，並提供切換 sourceMode、選擇組件與即時改寫測試標題的功能，
 * 後續將擴充為完整的三欄 Builder Studio。
 */
export function StudioPreviewSandbox({ initialPage }: StudioPreviewSandboxProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>('draft');
  const [draftComponents, setDraftComponents] = useState<readonly Component[]>(
    initialPage.draftComponents,
  );
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(
    initialPage.draftComponents[0]?.id ?? null,
  );

  const activeComponents =
    sourceMode === 'published' ? initialPage.publishedComponents : draftComponents;
  const selectedComponent =
    activeComponents.find((component) => component.id === selectedComponentId) ?? null;

  const selectedTitle =
    selectedComponent && 'title' in selectedComponent.props
      ? selectedComponent.props.title
      : null;

  const handleSelectedTitleChange = (nextTitle: string) => {
    if (!selectedComponentId || sourceMode !== 'draft') return;
    setDraftComponents((prev) =>
      prev.map((component) =>
        component.id === selectedComponentId
          ? updateComponentTitle(component, nextTitle)
          : component,
      ),
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-zinc-100 text-zinc-900">
      {/* 極簡頂部導航列 */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Home
          </Link>
          <BrandLogoMark size="sm" />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-zinc-900">{initialPage.title}</h1>
            <p className="font-mono text-[11px] text-zinc-500">/{initialPage.id}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Source mode"
            className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5"
          >
            {(['draft', 'published'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={sourceMode === mode}
                onClick={() => setSourceMode(mode)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                  sourceMode === mode
                    ? 'bg-white text-zinc-900 shadow-2xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <Link
            href={`/preview/${encodeURIComponent(initialPage.id)}?source=${sourceMode}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            Open Preview
            <ExternalLink className="size-3.5" aria-hidden />
          </Link>
        </div>
      </header>

      {/* 雙向橋接驗證工具條 */}
      <div className="border-b border-zinc-200 bg-zinc-50 px-4 py-2.5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
            <span className="inline-flex items-center gap-1 font-medium text-zinc-800">
              <Layers className="size-3.5 text-indigo-600" aria-hidden />
              父視窗選取狀態：
            </span>
            {selectedComponent ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200">
                {selectedComponent.type} #{selectedComponent.id}
              </span>
            ) : (
              <span className="rounded-full bg-zinc-200/70 px-2.5 py-0.5 text-[11px] text-zinc-600">
                點擊下方預覽區組件即可選取
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="studio-title-sync-input"
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700"
            >
              <Sparkles className="size-3.5 text-zinc-500" aria-hidden />
              即時修改選中組件標題：
            </label>
            <input
              id="studio-title-sync-input"
              type="text"
              value={selectedTitle ?? ''}
              disabled={sourceMode !== 'draft' || selectedTitle === null}
              placeholder={
                sourceMode !== 'draft'
                  ? 'published 快照為唯讀'
                  : '請選取含 title 的組件'
              }
              onChange={(event) => handleSelectedTitleChange(event.target.value)}
              className="w-60 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-zinc-100"
            />
          </div>
        </div>
      </div>

      {/* 中央 PreviewCanvas */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col p-4">
        <PreviewCanvas
          pageId={initialPage.id}
          sourceMode={sourceMode}
          components={activeComponents}
          selectedComponentId={selectedComponentId}
          onSelectComponent={setSelectedComponentId}
        />
      </main>
    </div>
  );
}
