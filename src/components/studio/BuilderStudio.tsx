'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  Check,
  ExternalLink,
  Layers,
  Loader2,
  Plus,
  Redo2,
  Save,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { BrandLogoMark } from '@/components/BrandLogo';
import {
  JsonInspector,
  type ValidationLogEntry,
} from '@/components/studio/JsonInspector';
import { PreviewCanvas } from '@/components/studio/PreviewCanvas';
import { usePatchHistory, type PatchHistoryEntry } from '@/hooks/usePatchHistory';
import { savePageDraftRequest } from '@/lib/pages-client';
import {
  createAddComponentPatch,
  createRemoveComponentPatch,
  hasDraftChanges,
  type JsonPatchOperation,
  type PatchApplyResult,
} from '@/lib/patch';
import type { ComponentType, PageDocument, SourceMode } from '@/schemas/page';
import {
  COMPONENT_REGISTRY,
  REGISTERED_COMPONENT_TYPES,
} from '@/schemas/registry';

type MobileColumnTab = 'copilot' | 'preview' | 'inspector';

type DraftSaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved'; readonly savedTimeLabel: string }
  | { readonly status: 'error'; readonly message: string };

export type BuilderStudioProps = {
  readonly initialPage: PageDocument;
};

function formatPatchSummary(patches: readonly JsonPatchOperation[]): string {
  if (patches.length === 0) return 'No structural diff';
  return patches
    .slice(0, 3)
    .map((operation) => `${operation.op} ${operation.path}`)
    .join(', ')
    .concat(patches.length > 3 ? ` (+${patches.length - 3} more)` : '');
}

function createLogEntry(
  action: string,
  result: PatchApplyResult,
): ValidationLogEntry {
  const now = new Date();
  const timestamp = now.toLocaleTimeString('en-GB', { hour12: false });

  if (!result.ok) {
    return {
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp,
      action,
      status: 'blocked',
      issues: result.issues,
    };
  }

  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    action,
    status: 'passed',
    issues: [],
    patchSummary: formatPatchSummary(result.patch),
  };
}

function createHistoryLogEntry(
  direction: 'Undo' | 'Redo',
  entry: PatchHistoryEntry,
): ValidationLogEntry {
  const now = new Date();
  const patches = direction === 'Undo' ? entry.inversePatch : entry.patch;
  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now.toLocaleTimeString('en-GB', { hour12: false }),
    action: `${direction}: ${entry.label}`,
    status: 'passed',
    issues: [],
    patchSummary: formatPatchSummary(patches),
  };
}

/**
 * Builder Studio 三欄工作台主殼層：
 * - 左欄：AI Copilot 預留對話區、Quick Component Chips（經 RFC 6902 Patch 插入）與頁面大綱
 * - 中欄：PreviewCanvas（iframe 沙盒雙向同步與 mobile 375px / desktop 視口切換）
 * - 右欄：JsonInspector（整頁／單組件上下文編輯、Zod 錯誤診斷與 Validation Log）
 */
export function BuilderStudio({ initialPage }: BuilderStudioProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>('draft');
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(
    initialPage.draftComponents[0]?.id ?? null,
  );
  const [mobileTab, setMobileTab] = useState<MobileColumnTab>('preview');
  const [validationLogs, setValidationLogs] = useState<
    readonly ValidationLogEntry[]
  >([]);
  const [lastPatchSummary, setLastPatchSummary] = useState<string>('Ready');
  const [persistedPage, setPersistedPage] = useState<PageDocument>(initialPage);
  const [saveState, setSaveState] = useState<DraftSaveState>({ status: 'idle' });
  const saveAbortControllerRef = useRef<AbortController | null>(null);

  const handleUndoLog = useCallback((entry: PatchHistoryEntry) => {
    setValidationLogs((prev) =>
      [createHistoryLogEntry('Undo', entry), ...prev].slice(0, 30),
    );
    setLastPatchSummary(`Undo (${formatPatchSummary(entry.inversePatch)})`);
  }, []);

  const handleRedoLog = useCallback((entry: PatchHistoryEntry) => {
    setValidationLogs((prev) =>
      [createHistoryLogEntry('Redo', entry), ...prev].slice(0, 30),
    );
    setLastPatchSummary(`Redo (${formatPatchSummary(entry.patch)})`);
  }, []);

  const {
    page,
    revision,
    canUndo,
    canRedo,
    undoCount,
    redoCount,
    commitPatch,
    commitDocument,
    undo,
    redo,
  } = usePatchHistory(initialPage, {
    enableShortcuts: sourceMode === 'draft',
    onUndo: handleUndoLog,
    onRedo: handleRedoLog,
  });

  const activeComponents =
    sourceMode === 'published'
      ? page.publishedComponents
      : page.draftComponents;

  const hasUnsavedChanges = useMemo(
    () => hasDraftChanges(persistedPage, page),
    [persistedPage, page],
  );

  const handleSaveDraft = useCallback(async () => {
    if (!hasUnsavedChanges) return;

    saveAbortControllerRef.current?.abort();
    const controller = new AbortController();
    saveAbortControllerRef.current = controller;
    setSaveState({ status: 'saving' });

    const result = await savePageDraftRequest(
      page.id,
      {
        id: page.id,
        title: page.title,
        draftComponents: page.draftComponents,
      },
      { signal: controller.signal },
    );

    if (saveAbortControllerRef.current === controller) {
      saveAbortControllerRef.current = null;
    }

    if (!result.ok) {
      if (result.aborted) return;
      setSaveState({ status: 'error', message: result.message });
      return;
    }

    setPersistedPage(result.data.page);
    setSaveState({
      status: 'saved',
      savedTimeLabel: new Date(result.data.page.updatedAt).toLocaleTimeString('en-GB', {
        hour12: false,
      }),
    });
  }, [hasUnsavedChanges, page.id, page.title, page.draftComponents]);

  useEffect(() => {
    return () => {
      saveAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  useEffect(() => {
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const hasModifier = (event.metaKey || event.ctrlKey) && !event.altKey;
      if (!hasModifier || event.key.toLowerCase() !== 's') return;

      event.preventDefault();
      if (hasUnsavedChanges && saveState.status !== 'saving') {
        void handleSaveDraft();
      }
    };

    window.addEventListener('keydown', handleSaveShortcut);
    return () => {
      window.removeEventListener('keydown', handleSaveShortcut);
    };
  }, [hasUnsavedChanges, saveState.status, handleSaveDraft]);

  const resolvedSelectedComponentId =
    selectedComponentId &&
    activeComponents.some((component) => component.id === selectedComponentId)
      ? selectedComponentId
      : null;

  const appendLog = useCallback((action: string, result: PatchApplyResult) => {
    const entry = createLogEntry(action, result);
    setValidationLogs((prev) => [entry, ...prev].slice(0, 30));
    if (result.ok) {
      setLastPatchSummary(formatPatchSummary(result.patch));
    }
  }, []);

  const handleApplyPageDocument = useCallback(
    (candidateDoc: unknown, actionLabel: string): PatchApplyResult => {
      const result = commitDocument(candidateDoc, actionLabel);
      appendLog(actionLabel, result);
      return result;
    },
    [commitDocument, appendLog],
  );

  const handleQuickAddComponent = (componentType: ComponentType) => {
    if (sourceMode !== 'draft') return;
    const { component, patch } = createAddComponentPatch(
      page,
      componentType,
      resolvedSelectedComponentId,
    );
    const label = `Add ${componentType} (#${component.id})`;
    const result = commitPatch(patch, label);
    appendLog(label, result);
    if (result.ok) {
      setSelectedComponentId(component.id);
    }
  };

  const handleRemoveComponent = (componentId: string) => {
    if (sourceMode !== 'draft') return;
    const patch = createRemoveComponentPatch(page, componentId);
    if (!patch) return;
    const label = `Remove #${componentId}`;
    const result = commitPatch(patch, label);
    appendLog(label, result);
    if (result.ok) {
      const nextFallback = result.document.draftComponents[0]?.id ?? null;
      setSelectedComponentId(nextFallback);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-100 text-zinc-900">
      {/* 頂部工作台導航欄 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Home
          </Link>
          <BrandLogoMark size="sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-zinc-900">
                {page.title}
              </h1>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${
                  page.status === 'published'
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-zinc-100 text-zinc-600 ring-1 ring-zinc-200'
                }`}
              >
                {page.status}
              </span>
            </div>
            <p className="truncate font-mono text-[11px] text-zinc-500">
              /{page.id} · {lastPatchSummary}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Patch history controls"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5"
          >
            <button
              type="button"
              disabled={!canUndo || sourceMode !== 'draft'}
              onClick={undo}
              title="Undo (Cmd/Ctrl + Z)"
              aria-label="Undo"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-white hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="size-3.5" aria-hidden />
              <span className="hidden sm:inline">Undo</span>
              {undoCount > 0 ? (
                <span className="rounded bg-zinc-200/80 px-1 font-mono text-[10px] text-zinc-700">
                  {undoCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              disabled={!canRedo || sourceMode !== 'draft'}
              onClick={redo}
              title="Redo (Cmd/Ctrl + Shift + Z)"
              aria-label="Redo"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-white hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Redo2 className="size-3.5" aria-hidden />
              <span className="hidden sm:inline">Redo</span>
              {redoCount > 0 ? (
                <span className="rounded bg-zinc-200/80 px-1 font-mono text-[10px] text-zinc-700">
                  {redoCount}
                </span>
              ) : null}
            </button>
          </div>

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

          <div className="flex items-center gap-2">
            {saveState.status === 'error' ? (
              <span
                role="status"
                title={saveState.message}
                className="inline-flex max-w-[200px] items-center gap-1 truncate rounded-md bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 ring-1 ring-rose-200"
              >
                <AlertCircle className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{saveState.message}</span>
              </span>
            ) : hasUnsavedChanges ? (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200"
              >
                <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
                Unsaved
              </span>
            ) : saveState.status === 'saved' ? (
              <span
                role="status"
                className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200"
              >
                <Check className="size-3 shrink-0" aria-hidden />
                Saved {saveState.savedTimeLabel}
              </span>
            ) : (
              <span
                role="status"
                className="hidden items-center gap-1 rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-500 sm:inline-flex"
              >
                Saved
              </span>
            )}

            <button
              type="button"
              disabled={!hasUnsavedChanges || saveState.status === 'saving'}
              onClick={() => {
                void handleSaveDraft();
              }}
              title={
                hasUnsavedChanges
                  ? 'Save draft changes to Redis (Cmd/Ctrl + S)'
                  : 'All draft changes saved'
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                hasUnsavedChanges
                  ? 'bg-indigo-600 text-white shadow-2xs hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-70'
                  : 'border border-zinc-200 bg-zinc-50 text-zinc-400 disabled:cursor-not-allowed'
              }`}
            >
              {saveState.status === 'saving' ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="size-3.5" aria-hidden />
                  Save Draft
                </>
              )}
            </button>
          </div>

          <Link
            href={`/preview/${encodeURIComponent(page.id)}?source=${sourceMode}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            Open Preview
            <ExternalLink className="size-3.5" aria-hidden />
          </Link>
        </div>
      </header>

      {/* 窄螢幕三欄切換頁籤 */}
      <div className="flex shrink-0 border-b border-zinc-200 bg-white px-3 lg:hidden">
        {(
          [
            { id: 'copilot', label: 'AI & Components' },
            { id: 'preview', label: 'Live Preview' },
            { id: 'inspector', label: 'Code & Zod' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobileTab(tab.id)}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              mobileTab === tab.id
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 三欄主體 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左欄：AI Copilot 預留區 + Quick Component Chips + 組件結構樹 */}
        <aside
          aria-label="AI Copilot and Component Palette"
          className={`min-h-0 w-full flex-col border-r border-zinc-200 bg-white lg:flex lg:w-72 lg:shrink-0 xl:w-80 ${
            mobileTab === 'copilot' ? 'flex' : 'hidden'
          }`}
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-indigo-600" aria-hidden />
              <span className="text-xs font-semibold text-zinc-900">
                AI Copilot Builder
              </span>
            </div>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600">
              Schema-First
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3.5">
            {/* AI 對話佔位卡片 */}
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3">
              <div className="flex items-start gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white">
                  <Bot className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 text-xs leading-relaxed text-zinc-600">
                  <p className="font-medium text-zinc-900">
                    結構化生成引擎已就緒
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    所有畫布修改皆透過 RFC 6902 JSON Patch 與 Zod
                    寫入防線驗證。自然語言對話串流將於後續接入此面板。
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-dashed border-zinc-200 bg-white px-2.5 py-2 text-[11px] text-zinc-400">
                <span>AI prompt input (coming soon)...</span>
              </div>
            </div>

            {/* Quick Component Chips */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                  Quick Component Chips
                </h2>
                {sourceMode !== 'draft' ? (
                  <span className="text-[10px] text-amber-600">Draft only</span>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {REGISTERED_COMPONENT_TYPES.map((type) => {
                  const entry = COMPONENT_REGISTRY[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      disabled={sourceMode !== 'draft'}
                      onClick={() => handleQuickAddComponent(type)}
                      title={`Insert ${entry.displayName} via JSON Patch`}
                      className="flex items-center justify-between gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-left text-[11px] font-medium text-zinc-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-900 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="truncate">{entry.displayName}</span>
                      <Plus
                        className="size-3 shrink-0 text-zinc-400"
                        aria-hidden
                      />
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 頁面組件結構大綱 */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                  <Layers className="size-3.5" aria-hidden />
                  Component Tree ({activeComponents.length})
                </h2>
                {resolvedSelectedComponentId ? (
                  <button
                    type="button"
                    onClick={() => setSelectedComponentId(null)}
                    className="text-[11px] text-zinc-500 hover:text-zinc-900"
                  >
                    Clear
                  </button>
                ) : null}
              </div>

              {activeComponents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-zinc-200 p-3 text-center text-[11px] text-zinc-400">
                  尚無組件
                </p>
              ) : (
                <ul className="space-y-1">
                  {activeComponents.map((component, index) => {
                    const isSelected =
                      component.id === resolvedSelectedComponentId;
                    return (
                      <li key={component.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedComponentId(component.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            isSelected
                              ? 'bg-indigo-50 font-medium text-indigo-900 ring-1 ring-indigo-200'
                              : 'text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          <span className="truncate">
                            <span className="mr-1.5 font-mono text-[10px] text-zinc-400">
                              {index + 1}.
                            </span>
                            {component.type}
                          </span>
                          <span className="truncate font-mono text-[10px] text-zinc-400">
                            {component.id}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </aside>

        {/* 中欄：PreviewCanvas */}
        <main
          className={`min-h-0 min-w-0 flex-1 flex-col p-3 xl:p-4 lg:flex ${
            mobileTab === 'preview' ? 'flex' : 'hidden'
          }`}
        >
          <PreviewCanvas
            pageId={page.id}
            sourceMode={sourceMode}
            components={activeComponents}
            selectedComponentId={resolvedSelectedComponentId}
            onSelectComponent={setSelectedComponentId}
          />
        </main>

        {/* 右欄：JsonInspector */}
        <div
          className={`min-h-0 w-full flex-col border-l border-zinc-200 lg:flex lg:w-[380px] lg:shrink-0 xl:w-[440px] ${
            mobileTab === 'inspector' ? 'flex' : 'hidden'
          }`}
        >
          <JsonInspector
            page={page}
            sourceMode={sourceMode}
            selectedComponentId={resolvedSelectedComponentId}
            historyRevision={revision}
            validationLogs={validationLogs}
            onSelectComponent={setSelectedComponentId}
            onApplyPageDocument={handleApplyPageDocument}
            onRemoveComponent={handleRemoveComponent}
          />
        </div>
      </div>
    </div>
  );
}
