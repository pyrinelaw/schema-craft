'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Code2,
  FileJson,
  Lock,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import { z } from 'zod';
import { handleCodeEditorTabKeyDown } from '@/lib/code-editor';
import type { PatchApplyResult, ValidationIssue } from '@/lib/patch';
import type { Component, PageDocument, SourceMode } from '@/schemas/page';
import {
  COMPONENT_REGISTRY,
  getComponentRegistryEntry,
  REGISTERED_COMPONENT_TYPES,
} from '@/schemas/registry';

export type ValidationLogEntry = {
  readonly id: string;
  readonly timestamp: string;
  readonly action: string;
  readonly status: 'passed' | 'blocked';
  readonly issues: readonly ValidationIssue[];
  readonly patchSummary?: string;
};

type InspectorTab = 'json' | 'schema' | 'logs';

const EDITOR_DEBOUNCE_MS = 800;

export type JsonEditorFlushResult =
  | { readonly status: 'idle' }
  | { readonly status: 'committed'; readonly document: PageDocument }
  | { readonly status: 'invalid' };

type PendingEditorCommit = {
  readonly contextKey: string;
  readonly revision: number;
  readonly sourceMode: SourceMode;
  readonly scope: 'component' | 'page';
  readonly targetComponentId: string | null;
  readonly targetComponentType: Component['type'] | null;
  readonly targetIndex: number;
  readonly baseJson: string;
  readonly text: string;
};

type EditorDraftState = {
  readonly contextKey: string;
  readonly revision: number;
  readonly baseJson: string;
  readonly syncedJson: string | null;
  readonly text: string;
  readonly parseError: string | null;
  readonly issues: readonly ValidationIssue[];
};

export type JsonInspectorProps = {
  readonly page: PageDocument;
  readonly sourceMode: SourceMode;
  readonly selectedComponentId: string | null;
  readonly historyRevision?: number;
  readonly validationLogs: readonly ValidationLogEntry[];
  readonly onSelectComponent?: (componentId: string | null) => void;
  readonly onApplyPageDocument: (
    candidateDoc: unknown,
    actionLabel: string,
  ) => PatchApplyResult;
  readonly onLogBlockedValidation?: (
    actionLabel: string,
    issues: readonly ValidationIssue[],
  ) => void;
  readonly onRemoveComponent?: (componentId: string) => void;
  readonly registerFlushPending?: (
    flush: (() => JsonEditorFlushResult) | null,
  ) => void;
  readonly onPendingChange?: (hasPending: boolean) => void;
};

/**
 * 右側 JSON 編輯與 Zod 校驗診斷面板：
 * - 點擊中間畫布組件時自動切換至單組件上下文檢視，並支援切回整頁文檔。
 * - 編輯 JSON 通過 `PageDocumentSchema.safeParse()` 後立即同步畫布；
 *   若語法錯誤或違反 Zod 規則，僅在本面板標示精確錯誤路徑，絕不破壞 `iframe` 畫面。
 */
export function JsonInspector({
  page,
  sourceMode,
  selectedComponentId,
  historyRevision = 0,
  validationLogs,
  onSelectComponent,
  onApplyPageDocument,
  onLogBlockedValidation,
  onRemoveComponent,
  registerFlushPending,
  onPendingChange,
}: JsonInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('json');
  const [pageOverrideForComponentId, setPageOverrideForComponentId] = useState<
    string | null
  >(null);
  const [editorDraft, setEditorDraft] = useState<EditorDraftState | null>(null);
  const [hasPendingDebounce, setHasPendingDebounce] = useState<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const pendingCommitRef = useRef<PendingEditorCommit | null>(null);
  const latestPropsRef = useRef({
    page,
    historyRevision,
    hasValidationErrors: false,
    onApplyPageDocument,
    onLogBlockedValidation,
    onSelectComponent,
  });

  useEffect(() => {
    onPendingChange?.(hasPendingDebounce);
  }, [hasPendingDebounce, onPendingChange]);

  const activeComponents =
    sourceMode === 'published'
      ? page.publishedComponents
      : page.draftComponents;
  const selectedIndex = selectedComponentId
    ? activeComponents.findIndex((item) => item.id === selectedComponentId)
    : -1;
  const selectedComponent: Component | null =
    selectedIndex >= 0 ? activeComponents[selectedIndex] : null;

  const effectiveScope: 'component' | 'page' =
    selectedComponent && pageOverrideForComponentId !== selectedComponent.id
      ? 'component'
      : 'page';

  const contextTarget =
    effectiveScope === 'component' && selectedComponent
      ? selectedComponent
      : page;
  const committedJson = useMemo(
    () => JSON.stringify(contextTarget, null, 2),
    [contextTarget],
  );
  const contextKey = `${sourceMode}:${effectiveScope}:${selectedComponent?.id ?? 'page'}`;

  const activeDraft =
    editorDraft &&
    editorDraft.contextKey === contextKey &&
    editorDraft.revision === historyRevision &&
    (editorDraft.syncedJson !== null
      ? editorDraft.syncedJson === committedJson
      : editorDraft.baseJson === committedJson)
      ? editorDraft
      : null;

  const editorText = activeDraft ? activeDraft.text : committedJson;
  const parseError = activeDraft?.parseError ?? null;
  const issues = activeDraft?.issues ?? [];
  const isReadOnly = sourceMode !== 'draft';
  const hasValidationErrors = parseError !== null || issues.length > 0;
  const blockedLogCount = validationLogs.filter(
    (entry) => entry.status === 'blocked',
  ).length;

  useEffect(() => {
    latestPropsRef.current = {
      page,
      historyRevision,
      hasValidationErrors,
      onApplyPageDocument,
      onLogBlockedValidation,
      onSelectComponent,
    };
  }, [
    page,
    historyRevision,
    hasValidationErrors,
    onApplyPageDocument,
    onLogBlockedValidation,
    onSelectComponent,
  ]);

  const schemaSpecPreview = useMemo(() => {
    if (selectedComponent) {
      const entry = getComponentRegistryEntry(selectedComponent.type);
      return JSON.stringify(
        {
          type: entry.type,
          category: entry.category,
          description: entry.description,
          jsonSchema: z.toJSONSchema(entry.propsSchema),
          defaultProps: entry.defaultProps,
        },
        null,
        2,
      );
    }

    const summary = Object.fromEntries(
      REGISTERED_COMPONENT_TYPES.map((type) => {
        const entry = COMPONENT_REGISTRY[type];
        return [
          type,
          {
            category: entry.category,
            description: entry.description,
            jsonSchema: z.toJSONSchema(entry.propsSchema),
          },
        ];
      }),
    );
    return JSON.stringify(summary, null, 2);
  }, [selectedComponent]);

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingCommitRef.current = null;
    setHasPendingDebounce(false);
  }, []);

  const commitPendingPayload = useCallback(
    (pending: PendingEditorCommit): JsonEditorFlushResult => {
      const {
        page: currentPage,
        historyRevision: currentRevision,
        onApplyPageDocument: applyDoc,
        onLogBlockedValidation: logBlockedValidation,
        onSelectComponent: selectComponent,
      } = latestPropsRef.current;

      // 若等待期間文檔已被 Undo / AI / Reset 等外部操作更新，略過過期草稿
      if (pending.revision !== currentRevision) {
        return { status: 'idle' };
      }

      const isComponentScope =
        pending.scope === 'component' &&
        Boolean(pending.targetComponentId) &&
        pending.targetIndex >= 0;
      const actionLabel = isComponentScope
        ? `JSON Edit (${pending.targetComponentType ?? 'Component'} #${pending.targetComponentId})`
        : 'JSON Edit (Page)';

      let parsedInput: unknown;
      try {
        parsedInput = JSON.parse(pending.text);
      } catch (error) {
        const parseMessage =
          error instanceof Error ? error.message : 'Invalid JSON syntax';
        setEditorDraft({
          contextKey: pending.contextKey,
          revision: currentRevision,
          baseJson: pending.baseJson,
          syncedJson: null,
          text: pending.text,
          parseError: parseMessage,
          issues: [],
        });
        logBlockedValidation?.(actionLabel, [
          {
            path: '(json-syntax)',
            message: parseMessage,
          },
        ]);
        return { status: 'invalid' };
      }

      let candidateDoc: unknown = parsedInput;

      if (isComponentScope) {
        const nextDraftComponents = currentPage.draftComponents.map(
          (item, index) => (index === pending.targetIndex ? parsedInput : item),
        );
        candidateDoc = {
          ...currentPage,
          draftComponents: nextDraftComponents,
        };
      }

      const result = applyDoc(candidateDoc, actionLabel);
      if (!result.ok) {
        setEditorDraft({
          contextKey: pending.contextKey,
          revision: currentRevision,
          baseJson: pending.baseJson,
          syncedJson: null,
          text: pending.text,
          parseError: null,
          issues: result.issues,
        });
        return { status: 'invalid' };
      }

      const currentComponent =
        pending.scope === 'component' && pending.targetIndex >= 0
          ? currentPage.draftComponents[pending.targetIndex] ?? null
          : null;
      const currentCommittedTarget =
        pending.scope === 'component' && currentComponent
          ? currentComponent
          : currentPage;
      const updatedComponent =
        pending.scope === 'component' && pending.targetIndex >= 0
          ? result.document.draftComponents[pending.targetIndex] ?? null
          : null;
      const nextCommittedTarget =
        pending.scope === 'component' && updatedComponent
          ? updatedComponent
          : result.document;
      const nextCommittedJson = JSON.stringify(
        result.patch.length > 0 ? nextCommittedTarget : currentCommittedTarget,
        null,
        2,
      );
      const nextContextKey = `${pending.sourceMode}:${pending.scope}:${
        pending.scope === 'component' && updatedComponent
          ? updatedComponent.id
          : 'page'
      }`;

      if (
        pending.scope === 'component' &&
        updatedComponent &&
        pending.targetComponentId &&
        updatedComponent.id !== pending.targetComponentId
      ) {
        selectComponent?.(updatedComponent.id);
      }

      const nextRevision =
        result.patch.length > 0 ? currentRevision + 1 : currentRevision;

      setEditorDraft({
        contextKey: nextContextKey,
        revision: nextRevision,
        baseJson: nextCommittedJson,
        syncedJson: nextCommittedJson,
        text: pending.text,
        parseError: null,
        issues: [],
      });

      return { status: 'committed', document: result.document };
    },
    [],
  );

  const flushPendingEdit = useCallback((): JsonEditorFlushResult => {
    const pending = pendingCommitRef.current;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingCommitRef.current = null;
    setHasPendingDebounce(false);

    if (!pending) {
      return latestPropsRef.current.hasValidationErrors
        ? { status: 'invalid' }
        : { status: 'idle' };
    }
    return commitPendingPayload(pending);
  }, [commitPendingPayload]);

  useEffect(() => {
    registerFlushPending?.(flushPendingEdit);
    return () => {
      registerFlushPending?.(null);
    };
  }, [registerFlushPending, flushPendingEdit]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const handleJsonChange = (nextText: string) => {
    if (isReadOnly) return;

    const baseJson = committedJson;

    if (nextText === committedJson) {
      clearPendingDebounce();
      setEditorDraft(null);
      return;
    }

    setEditorDraft({
      contextKey,
      revision: historyRevision,
      baseJson,
      syncedJson: null,
      text: nextText,
      parseError: null,
      issues: [],
    });

    pendingCommitRef.current = {
      contextKey,
      revision: historyRevision,
      sourceMode,
      scope: effectiveScope,
      targetComponentId: selectedComponent?.id ?? null,
      targetComponentType: selectedComponent?.type ?? null,
      targetIndex: selectedIndex,
      baseJson,
      text: nextText,
    };
    setHasPendingDebounce(true);

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      const pending = pendingCommitRef.current;
      pendingCommitRef.current = null;
      setHasPendingDebounce(false);
      if (pending) {
        commitPendingPayload(pending);
      }
    }, EDITOR_DEBOUNCE_MS);
  };

  const handleResetEditor = () => {
    clearPendingDebounce();
    setEditorDraft(null);
  };

  const handleSwitchScope = (nextScope: 'component' | 'page') => {
    flushPendingEdit();
    setEditorDraft(null);
    if (nextScope === 'page' && selectedComponent) {
      setPageOverrideForComponentId(selectedComponent.id);
      return;
    }
    setPageOverrideForComponentId(null);
  };

  const handleSwitchTab = (nextTab: InspectorTab) => {
    if (activeTab === 'json' && nextTab !== 'json') {
      flushPendingEdit();
    }
    setActiveTab(nextTab);
  };

  return (
    <aside
      aria-label="Code Editor and Property Schema"
      className="flex h-full min-h-0 flex-col bg-zinc-950 text-zinc-100"
    >
      {/* 標題列與上下文指示 */}
      <header className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Code2 className="size-4 text-indigo-400" aria-hidden />
          <span className="text-xs font-semibold tracking-tight text-zinc-100">
            Code Editor &amp; Schema
          </span>
        </div>

        <span
          data-validation-status={
            hasValidationErrors ? 'invalid' : hasPendingDebounce ? 'pending' : 'valid'
          }
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            hasValidationErrors
              ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
              : hasPendingDebounce
                ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
                : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
          }`}
        >
          {parseError !== null ? (
            <>
              <AlertCircle className="size-3" aria-hidden />
              JSON Error
            </>
          ) : issues.length > 0 ? (
            <>
              <AlertCircle className="size-3" aria-hidden />
              Zod Blocked
            </>
          ) : hasPendingDebounce ? (
            <>
              <Clock3 className="size-3" aria-hidden />
              Pending Sync
            </>
          ) : (
            <>
              <CheckCircle2 className="size-3" aria-hidden />
              Zod Valid
            </>
          )}
        </span>
      </header>

      {/* 分頁切換列 */}
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/60 px-2.5 pt-1.5">
        <div
          role="tablist"
          aria-label="Inspector tabs"
          className="flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'json'}
            onClick={() => handleSwitchTab('json')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'json'
                ? 'border-indigo-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FileJson className="size-3.5" aria-hidden />
            schema.json
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'schema'}
            onClick={() => handleSwitchTab('schema')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'schema'
                ? 'border-indigo-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <ShieldCheck className="size-3.5" aria-hidden />
            Zod Spec
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            onClick={() => handleSwitchTab('logs')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'logs'
                ? 'border-indigo-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Terminal className="size-3.5" aria-hidden />
            Validation Log
            {blockedLogCount > 0 ? (
              <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 font-mono text-[10px] text-rose-300">
                {blockedLogCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* Tab 1: 可編輯 JSON（整頁 / 單組件上下文） */}
      {activeTab === 'json' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 上下文與操作條 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/40 px-3 py-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              {selectedComponent ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleSwitchScope('component')}
                    className={`rounded px-2 py-0.5 font-mono transition-colors ${
                      effectiveScope === 'component'
                        ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/40'
                        : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                    }`}
                  >
                    {selectedComponent.type} #{selectedComponent.id}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchScope('page')}
                    className={`rounded px-2 py-0.5 transition-colors ${
                      effectiveScope === 'page'
                        ? 'bg-zinc-700 text-white'
                        : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                    }`}
                  >
                    Full Page
                  </button>
                </>
              ) : (
                <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-zinc-200">
                  Full Page ({page.id})
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {activeDraft ? (
                <button
                  type="button"
                  onMouseDown={clearPendingDebounce}
                  onClick={handleResetEditor}
                  className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-300 transition-colors hover:bg-zinc-800"
                >
                  <RotateCcw className="size-3" aria-hidden />
                  Revert
                </button>
              ) : null}

              {!isReadOnly &&
              effectiveScope === 'component' &&
              selectedComponent &&
              onRemoveComponent ? (
                <button
                  type="button"
                  onMouseDown={clearPendingDebounce}
                  onClick={() => {
                    clearPendingDebounce();
                    setEditorDraft(null);
                    onRemoveComponent(selectedComponent.id);
                  }}
                  title="Remove selected component"
                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300 transition-colors hover:bg-rose-500/20"
                >
                  <Trash2 className="size-3" aria-hidden />
                  Delete
                </button>
              ) : null}
            </div>
          </div>

          {isReadOnly ? (
            <div className="flex items-center gap-1.5 border-b border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              <Lock className="size-3.5 shrink-0" aria-hidden />
              <span>
                Published snapshot is read-only. Switch back to Draft mode to edit and sync.
              </span>
            </div>
          ) : null}

          {/* 代碼編輯區 */}
          <div className="min-h-0 flex-1 p-2">
            <textarea
              aria-label="Schema JSON editor"
              spellCheck={false}
              readOnly={isReadOnly}
              value={editorText}
              onChange={(event) => handleJsonChange(event.target.value)}
              onBlur={() => {
                flushPendingEdit();
              }}
              onKeyDown={(event) => handleCodeEditorTabKeyDown(event, handleJsonChange)}
              className="h-full w-full resize-none rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 font-mono text-xs leading-5 text-zinc-100 focus:border-indigo-500 focus:outline-none read-only:cursor-default read-only:text-zinc-400"
            />
          </div>

          {/* 底部即時 Zod 診斷區 */}
          <div
            data-testid="zod-diagnostics"
            className={`max-h-44 overflow-y-auto border-t px-3.5 py-2.5 text-xs ${
              hasValidationErrors
                ? 'border-rose-500/40 bg-rose-950/50 text-rose-200'
                : 'border-zinc-800 bg-zinc-900/80 text-zinc-300'
            }`}
          >
            {parseError ? (
              <div className="space-y-1">
                <p className="font-semibold text-rose-300">
                  JSON Syntax Error (canvas retains last valid state)
                </p>
                <p className="break-all font-mono text-[11px] text-rose-200">
                  {parseError}
                </p>
              </div>
            ) : issues.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-semibold text-rose-300">
                  ZodError blocked {issues.length} schema{' '}
                  {issues.length === 1 ? 'violation' : 'violations'} (iframe protected)
                </p>
                <ul className="space-y-1">
                  {issues.map((issue, index) => (
                    <li
                      key={`${issue.path}-${index}`}
                      className="rounded bg-rose-950/80 px-2 py-1 font-mono text-[11px] leading-snug text-rose-200 ring-1 ring-rose-500/25"
                    >
                      <span className="font-semibold text-rose-300">
                        {issue.path}
                      </span>
                      : <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : hasPendingDebounce ? (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-indigo-300">
                  <Clock3 className="size-3.5" aria-hidden />
                  Typing paused sync (validates &amp; records 1 undo step after 0.8s)...
                </span>
                <span className="font-mono text-zinc-500">
                  {activeComponents.length} components
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="size-3.5" aria-hidden />
                  PageDocumentSchema.safeParse() PASSED (0 errors)
                </span>
                <span className="font-mono text-zinc-500">
                  {activeComponents.length} components
                </span>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Tab 2: 唯讀 Code-as-Schema 契約檢視 */}
      {activeTab === 'schema' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/40 px-3.5 py-2 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="size-3 text-indigo-400" aria-hidden />
              Read-Only · Source of Truth (src/schemas/)
            </span>
            <span className="font-mono text-zinc-300">
              {selectedComponent ? selectedComponent.type : 'All 8 Components'}
            </span>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto p-3.5 font-mono text-[11px] leading-5 text-zinc-200">
            {schemaSpecPreview}
          </pre>
        </div>
      ) : null}

      {/* Tab 3: Validation Log 時間線 */}
      {activeTab === 'logs' ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {validationLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
              尚未有操作紀錄，編輯 JSON 或插入組件即可檢視校驗軌跡。
            </div>
          ) : (
            <ul className="space-y-2">
              {validationLogs.map((entry) => (
                <li
                  key={entry.id}
                  className={`rounded-lg border p-2.5 font-mono text-[11px] ${
                    entry.status === 'blocked'
                      ? 'border-rose-500/30 bg-rose-950/30 text-rose-200'
                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-zinc-100">
                      {entry.action}
                    </span>
                    <span
                      className={
                        entry.status === 'blocked'
                          ? 'text-rose-400'
                          : 'text-emerald-400'
                      }
                    >
                      {entry.status === 'blocked' ? 'FAILED' : 'PASSED'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-zinc-500">
                    {entry.timestamp}
                  </p>
                  {entry.patchSummary ? (
                    <p className="mt-1 text-[11px] text-indigo-300">
                      {entry.patchSummary}
                    </p>
                  ) : null}
                  {entry.issues.length > 0 ? (
                    <ul className="mt-1.5 space-y-1">
                      {entry.issues.map((issue, index) => (
                        <li
                          key={`${entry.id}-issue-${index}`}
                          className="text-rose-300"
                        >
                          {issue.path}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </aside>
  );
}
