'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  Layers,
  Loader2,
  Plus,
  Redo2,
  Rocket,
  Save,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  AiChatPanel,
  type AiChatMessage,
  type SelectedPatchTarget,
} from '@/components/studio/AiChatPanel';
import {
  JsonInspector,
  type JsonEditorFlushResult,
  type ValidationLogEntry,
} from '@/components/studio/JsonInspector';
import { PreviewCanvas } from '@/components/studio/PreviewCanvas';
import { usePatchHistory, type PatchHistoryEntry } from '@/hooks/usePatchHistory';
import {
  generateComponentPatchRequest,
  streamGeneratePageRequest,
} from '@/lib/generate-client';
import {
  publishPageRequest,
  savePageDraftRequest,
} from '@/lib/pages-client';
import {
  createAddComponentPatch,
  createRemoveComponentPatch,
  hasDraftChanges,
  hasUnpublishedChanges,
  type JsonPatchOperation,
  type PatchApplyResult,
  type ValidationIssue,
} from '@/lib/patch';
import type {
  Component,
  ComponentType,
  PageDocument,
  SourceMode,
} from '@/schemas/page';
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

type PublishActionState =
  | { readonly status: 'idle' }
  | { readonly status: 'publishing' };

type StudioToastState = {
  readonly id: string;
  readonly tone: 'success' | 'error';
  readonly title: string;
  readonly detail: string;
};

type StreamingPreviewState = {
  readonly title?: string;
  readonly components: readonly Component[];
};

function patchAssistantMessage(
  messages: readonly AiChatMessage[],
  assistantId: string,
  updater: (
    prev: Extract<AiChatMessage, { role: 'assistant' }>,
  ) => Extract<AiChatMessage, { role: 'assistant' }>,
): readonly AiChatMessage[] {
  return messages.map((item) =>
    item.id === assistantId && item.role === 'assistant' ? updater(item) : item,
  );
}

function createPublishLogEntry(publishedCount: number): ValidationLogEntry {
  const now = new Date();
  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now.toLocaleTimeString('en-GB', { hour12: false }),
    action: 'Publish Snapshot',
    status: 'passed',
    issues: [],
    patchSummary:
      publishedCount === 0
        ? 'Published empty snapshot (0 blocks)'
        : `Locked ${publishedCount} block${publishedCount === 1 ? '' : 's'} into publishedComponents`,
  };
}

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

function createBlockedLogEntry(
  action: string,
  issues: readonly ValidationIssue[],
): ValidationLogEntry {
  const now = new Date();
  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now.toLocaleTimeString('en-GB', { hour12: false }),
    action,
    status: 'blocked',
    issues,
  };
}

function createLogEntry(
  action: string,
  result: PatchApplyResult,
): ValidationLogEntry {
  if (!result.ok) {
    return createBlockedLogEntry(action, result.issues);
  }

  const now = new Date();
  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now.toLocaleTimeString('en-GB', { hour12: false }),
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
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileColumnTab>('preview');
  const [validationLogs, setValidationLogs] = useState<
    readonly ValidationLogEntry[]
  >([]);
  const [lastPatchSummary, setLastPatchSummary] = useState<string>('Ready');
  const [persistedPage, setPersistedPage] = useState<PageDocument>(initialPage);
  const [saveState, setSaveState] = useState<DraftSaveState>({ status: 'idle' });
  const [publishState, setPublishState] = useState<PublishActionState>({
    status: 'idle',
  });
  const [studioToast, setStudioToast] = useState<StudioToastState | null>(null);
  const saveAbortControllerRef = useRef<AbortController | null>(null);
  const publishAbortControllerRef = useRef<AbortController | null>(null);
  const [chatMessages, setChatMessages] = useState<readonly AiChatMessage[]>([]);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [streamingPreview, setStreamingPreview] =
    useState<StreamingPreviewState | null>(null);
  const generateAbortControllerRef = useRef<AbortController | null>(null);
  const streamingLatestRef = useRef<StreamingPreviewState | null>(null);
  const flushJsonPendingRef = useRef<(() => JsonEditorFlushResult) | null>(null);
  const [hasPendingJsonEdit, setHasPendingJsonEdit] = useState<boolean>(false);
  const isPublishing = publishState.status === 'publishing';
  const isBusy = isGenerating || isPublishing;

  const registerFlushPending = useCallback(
    (flush: (() => JsonEditorFlushResult) | null) => {
      flushJsonPendingRef.current = flush;
    },
    [],
  );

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
    syncPublishedSnapshot,
  } = usePatchHistory(initialPage, {
    enableShortcuts: sourceMode === 'draft' && !isBusy,
    onUndo: handleUndoLog,
    onRedo: handleRedoLog,
  });

  const displayTitle =
    sourceMode === 'draft' && streamingPreview?.title
      ? streamingPreview.title
      : page.title;

  const activeComponents =
    sourceMode === 'published'
      ? page.publishedComponents
      : streamingPreview && streamingPreview.components.length > 0
        ? streamingPreview.components
        : page.draftComponents;

  const hasUnsavedChanges = useMemo(
    () => hasDraftChanges(persistedPage, page),
    [persistedPage, page],
  );

  const hasPendingPublish = useMemo(
    () =>
      page.status !== 'published' ||
      hasUnsavedChanges ||
      hasUnpublishedChanges(page),
    [page, hasUnsavedChanges],
  );

  const handleSaveDraft = useCallback(
    async (explicitPage?: PageDocument) => {
      if (isBusy) return;

      let targetPage = explicitPage ?? page;
      if (!explicitPage) {
        const flushResult = flushJsonPendingRef.current?.() ?? { status: 'idle' };
        if (flushResult.status === 'invalid') {
          setStudioToast({
            id: `toast_${Date.now()}`,
            tone: 'error',
            title: 'Draft Not Saved',
            detail: 'Fix the JSON syntax or Zod schema errors in Code Editor first.',
          });
          return;
        }
        if (flushResult.status === 'committed') {
          targetPage = flushResult.document;
        }
      }

      if (!hasDraftChanges(persistedPage, targetPage)) return;

      saveAbortControllerRef.current?.abort();
      const controller = new AbortController();
      saveAbortControllerRef.current = controller;
      setSaveState({ status: 'saving' });

      const result = await savePageDraftRequest(
        targetPage.id,
        {
          id: targetPage.id,
          title: targetPage.title,
          draftComponents: targetPage.draftComponents,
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
    },
    [isBusy, page, persistedPage],
  );

  const handlePublishPage = useCallback(async () => {
    if (isBusy) return;

    let targetPage = page;
    const flushResult = flushJsonPendingRef.current?.() ?? { status: 'idle' };
    if (flushResult.status === 'invalid') {
      setStudioToast({
        id: `toast_${Date.now()}`,
        tone: 'error',
        title: 'Publish Blocked',
        detail: 'Fix the JSON syntax or Zod schema errors in Code Editor before publishing.',
      });
      return;
    }
    if (flushResult.status === 'committed') {
      targetPage = flushResult.document;
    }

    publishAbortControllerRef.current?.abort();
    const controller = new AbortController();
    publishAbortControllerRef.current = controller;
    setPublishState({ status: 'publishing' });

    const result = await publishPageRequest(
      targetPage.id,
      {
        id: targetPage.id,
        title: targetPage.title,
        draftComponents: targetPage.draftComponents,
      },
      { signal: controller.signal },
    );

    if (publishAbortControllerRef.current === controller) {
      publishAbortControllerRef.current = null;
    }
    setPublishState({ status: 'idle' });

    if (!result.ok) {
      if (result.aborted) return;
      setStudioToast({
        id: `toast_${Date.now()}`,
        tone: 'error',
        title: 'Publish Failed',
        detail: result.message,
      });
      return;
    }

    const publishedPage = result.data.page;
    const publishedCount = publishedPage.publishedComponents.length;
    syncPublishedSnapshot(publishedPage);
    setPersistedPage(publishedPage);
    setSaveState({
      status: 'saved',
      savedTimeLabel: new Date(publishedPage.updatedAt).toLocaleTimeString('en-GB', {
        hour12: false,
      }),
    });
    setValidationLogs((prev) => [createPublishLogEntry(publishedCount), ...prev].slice(0, 30));
    setLastPatchSummary(`Published (${publishedCount} blocks locked)`);
    setStudioToast({
      id: `toast_${Date.now()}`,
      tone: 'success',
      title: 'Page Published',
      detail:
        publishedCount === 0
          ? 'Draft saved and empty snapshot (0 blocks) locked for Published preview.'
          : `Draft saved and ${publishedCount} ${publishedCount === 1 ? 'component' : 'components'} locked into Published snapshot.`,
    });
  }, [isBusy, page, syncPublishedSnapshot]);

  useEffect(() => {
    if (!studioToast) return;
    const timerId = window.setTimeout(() => {
      setStudioToast((current) => (current?.id === studioToast.id ? null : current));
    }, 5000);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [studioToast]);

  useEffect(() => {
    return () => {
      saveAbortControllerRef.current?.abort();
      publishAbortControllerRef.current?.abort();
      generateAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!hasUnsavedChanges && !hasPendingJsonEdit) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges, hasPendingJsonEdit]);

  useEffect(() => {
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const hasModifier = (event.metaKey || event.ctrlKey) && !event.altKey;
      if (!hasModifier || event.key.toLowerCase() !== 's') return;

      event.preventDefault();
      if (isBusy || saveState.status === 'saving') return;

      const flushResult = flushJsonPendingRef.current?.() ?? { status: 'idle' };
      if (flushResult.status === 'invalid') {
        setStudioToast({
          id: `toast_${Date.now()}`,
          tone: 'error',
          title: 'Draft Not Saved',
          detail: 'Fix the JSON syntax or Zod schema errors in Code Editor first.',
        });
        return;
      }

      const candidatePage =
        flushResult.status === 'committed' ? flushResult.document : page;
      if (hasDraftChanges(persistedPage, candidatePage)) {
        void handleSaveDraft(candidatePage);
      }
    };

    window.addEventListener('keydown', handleSaveShortcut);
    return () => {
      window.removeEventListener('keydown', handleSaveShortcut);
    };
  }, [isBusy, saveState.status, page, persistedPage, handleSaveDraft]);

  const resolvedSelectedComponentId =
    selectedComponentId &&
    activeComponents.some((component) => component.id === selectedComponentId)
      ? selectedComponentId
      : null;

  const selectedDraftIndex =
    sourceMode === 'draft' && resolvedSelectedComponentId
      ? page.draftComponents.findIndex(
          (component) => component.id === resolvedSelectedComponentId,
        )
      : -1;
  const selectedDraftComponent =
    selectedDraftIndex >= 0 ? page.draftComponents[selectedDraftIndex] : null;
  const selectedPatchTarget: SelectedPatchTarget | null = selectedDraftComponent
    ? {
        id: selectedDraftComponent.id,
        type: selectedDraftComponent.type,
        index: selectedDraftIndex,
      }
    : null;

  const appendLog = useCallback((action: string, result: PatchApplyResult) => {
    const entry = createLogEntry(action, result);
    setValidationLogs((prev) => [entry, ...prev].slice(0, 30));
    if (result.ok) {
      setLastPatchSummary(formatPatchSummary(result.patch));
    }
  }, []);

  const appendBlockedLog = useCallback(
    (action: string, issues: readonly ValidationIssue[]) => {
      const entry = createBlockedLogEntry(action, issues);
      setValidationLogs((prev) => [entry, ...prev].slice(0, 30));
    },
    [],
  );

  const handleApplyPageDocument = useCallback(
    (candidateDoc: unknown, actionLabel: string): PatchApplyResult => {
      const result = commitDocument(candidateDoc, actionLabel);
      appendLog(actionLabel, result);
      return result;
    },
    [commitDocument, appendLog],
  );

  const handleInspectorApplyPageDocument = useCallback(
    (candidateDoc: unknown, actionLabel: string): PatchApplyResult => {
      if (isBusy) {
        return {
          ok: false,
          stage: 'patch-apply',
          issues: [
            {
              path: '(studio)',
              message:
                'Wait for the active AI generation or publish request to finish before applying manual JSON edits',
            },
          ],
        };
      }
      return handleApplyPageDocument(candidateDoc, actionLabel);
    },
    [isBusy, handleApplyPageDocument],
  );

  const handleStopGenerate = useCallback(() => {
    generateAbortControllerRef.current?.abort();
  }, []);

  const handleGeneratePage = useCallback(
    async (prompt: string) => {
      if (sourceMode !== 'draft' || isBusy) return;

      generateAbortControllerRef.current?.abort();
      const controller = new AbortController();
      generateAbortControllerRef.current = controller;

      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const userMessageId = `msg_user_${suffix}`;
      const assistantMessageId = `msg_ai_${suffix}`;

      const updateAssistantMessage = (
        updater: (
          prev: Extract<AiChatMessage, { role: 'assistant' }>,
        ) => Extract<AiChatMessage, { role: 'assistant' }>,
      ) => {
        setChatMessages((prev) =>
          prev.map((item) =>
            item.id === assistantMessageId && item.role === 'assistant'
              ? updater(item)
              : item,
          ),
        );
      };

      setChatMessages((prev) => [
        ...prev,
        { id: userMessageId, role: 'user', text: prompt },
        {
          id: assistantMessageId,
          role: 'assistant',
          status: 'streaming',
          componentCount: 0,
        },
      ]);
      setIsGenerating(true);
      streamingLatestRef.current = { components: [] };
      setStreamingPreview({ components: [] });
      setLastPatchSummary('AI Streaming...');

      const streamResult = await streamGeneratePageRequest(
        {
          prompt,
          pageId: page.id,
          currentTitle: page.title,
        },
        {
          onStart: (event) => {
            updateAssistantMessage((prev) => ({
              ...prev,
              model: event.model,
            }));
          },
          onPartial: (event) => {
            const nextPreview: StreamingPreviewState = {
              title: event.title,
              components: event.components,
            };
            streamingLatestRef.current = nextPreview;
            setStreamingPreview(nextPreview);

            if (event.components.length > 0) {
              setLastPatchSummary(
                `AI Streaming (${event.components.length} blocks)...`,
              );
            }
            updateAssistantMessage((prev) => ({
              ...prev,
              componentCount: event.components.length,
              pendingType: event.pendingType,
            }));
          },
          onRepairing: (event) => {
            setLastPatchSummary(
              `Zod Guardrail repairing (${event.attempt}/${event.maxAttempts})...`,
            );
            appendLog(`AI Guardrail Intercept (Auto-Repair #${event.attempt})`, {
              ok: false,
              stage: 'document-schema',
              issues: event.issues,
            });
            updateAssistantMessage((prev) => ({
              ...prev,
              pendingType: undefined,
              repairState: {
                attempt: event.attempt,
                maxAttempts: event.maxAttempts,
                issues: event.issues,
              },
            }));
          },
        },
        { signal: controller.signal },
      );

      if (generateAbortControllerRef.current === controller) {
        generateAbortControllerRef.current = null;
      }

      const latestPartial = streamingLatestRef.current;
      streamingLatestRef.current = null;

      if (!streamResult.ok) {
        if (streamResult.aborted) {
          const partialComponents = latestPartial?.components ?? [];
          if (partialComponents.length > 0) {
            const stoppedDoc: PageDocument = {
              id: page.id,
              title: latestPartial?.title ?? page.title,
              status: page.status,
              updatedAt: page.updatedAt,
              draftComponents: [...partialComponents],
              publishedComponents: page.publishedComponents,
            };
            const applyResult = handleApplyPageDocument(
              stoppedDoc,
              'AI Generate Page (Stopped)',
            );
            if (applyResult.ok) {
              setSelectedComponentId(null);
            }
          } else {
            setLastPatchSummary('Ready');
          }

          setStreamingPreview(null);
          setIsGenerating(false);
          updateAssistantMessage((prev) => ({
            ...prev,
            status: 'stopped',
            componentCount: partialComponents.length,
            pendingType: undefined,
            repairState: undefined,
          }));
          return;
        }

        setStreamingPreview(null);
        setIsGenerating(false);
        setLastPatchSummary('AI generation blocked by guardrail');
        if (streamResult.issues && streamResult.issues.length > 0) {
          appendLog('AI Guardrail Blocked Output', {
            ok: false,
            stage: 'document-schema',
            issues: streamResult.issues,
          });
        }
        updateAssistantMessage((prev) => ({
          ...prev,
          status: 'error',
          pendingType: undefined,
          repairState: undefined,
          guardrailIssues: streamResult.issues,
          errorCode: streamResult.code,
          errorMessage: streamResult.message,
        }));
        return;
      }

      const { event } = streamResult;
      const generatedDoc: PageDocument = {
        id: page.id,
        title: event.title ?? page.title,
        status: page.status,
        updatedAt: page.updatedAt,
        draftComponents: event.components,
        publishedComponents: page.publishedComponents,
      };

      const actionLabel =
        event.validationStatus === 'repaired'
          ? `AI Generate Page (Self-Healed #${event.repairAttempts})`
          : event.validationStatus === 'partial_fallback'
            ? `AI Generate Page (Fallback, ${event.droppedCount} skipped)`
            : 'AI Generate Page';

      const applyResult = handleApplyPageDocument(generatedDoc, actionLabel);
      setStreamingPreview(null);
      setIsGenerating(false);

      if (!applyResult.ok) {
        setLastPatchSummary('Zod validation blocked generated page');
        updateAssistantMessage((prev) => ({
          ...prev,
          status: 'error',
          pendingType: undefined,
          repairState: undefined,
          guardrailIssues: applyResult.issues,
          errorCode: 'DOCUMENT_VALIDATION_FAILED',
          errorMessage:
            applyResult.issues[0]?.message ??
            'Generated page document failed schema validation',
        }));
        return;
      }

      setSelectedComponentId(null);
      const displayIssues: readonly ValidationIssue[] | undefined =
        event.validationStatus === 'repaired'
          ? event.repairedFromIssues
          : event.issues;

      updateAssistantMessage((prev) => ({
        ...prev,
        status: 'done',
        componentCount: event.components.length,
        droppedCount: event.droppedCount,
        validationStatus: event.validationStatus,
        repairAttempts: event.repairAttempts,
        repairState: undefined,
        guardrailIssues: displayIssues,
        ttftMs: event.ttftMs,
        latencyMs: event.latencyMs,
        usage: event.usage,
        pendingType: undefined,
      }));
    },
    [
      sourceMode,
      isBusy,
      page.id,
      page.title,
      page.status,
      page.updatedAt,
      page.publishedComponents,
      appendLog,
      handleApplyPageDocument,
    ],
  );

  const handleGenerateComponentPatch = useCallback(
    async (
      prompt: string,
      target: { readonly component: Component; readonly index: number },
    ) => {
      if (sourceMode !== 'draft' || isBusy) return;

      generateAbortControllerRef.current?.abort();
      const controller = new AbortController();
      generateAbortControllerRef.current = controller;

      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const userMessageId = `msg_user_${suffix}`;
      const assistantMessageId = `msg_ai_${suffix}`;
      const targetLabel = `${target.component.type} (#${target.component.id})`;

      const updatePatchMessage = (
        updater: (
          prev: Extract<AiChatMessage, { role: 'assistant' }>,
        ) => Extract<AiChatMessage, { role: 'assistant' }>,
      ) => {
        setChatMessages((prev) =>
          patchAssistantMessage(prev, assistantMessageId, updater),
        );
      };

      setChatMessages((prev) => [
        ...prev,
        { id: userMessageId, role: 'user', text: prompt },
        {
          id: assistantMessageId,
          role: 'assistant',
          status: 'streaming',
          mode: 'patch',
          targetLabel,
          componentCount: 1,
        },
      ]);
      setIsGenerating(true);
      setLastPatchSummary(`AI Patching ${targetLabel}...`);

      const result = await generateComponentPatchRequest(
        {
          prompt,
          targetIndex: target.index,
          component: target.component,
        },
        { signal: controller.signal },
      );

      if (generateAbortControllerRef.current === controller) {
        generateAbortControllerRef.current = null;
      }
      setIsGenerating(false);

      if (!result.ok) {
        if (result.aborted) {
          setLastPatchSummary('AI patch cancelled');
          updatePatchMessage((prev) => ({
            ...prev,
            status: 'stopped',
          }));
          return;
        }

        setLastPatchSummary(`AI patch failed: ${result.code}`);
        if (result.issues && result.issues.length > 0) {
          appendLog(`AI Patch Guardrail Blocked (${targetLabel})`, {
            ok: false,
            stage: 'patch-apply',
            issues: result.issues,
          });
        }
        updatePatchMessage((prev) => ({
          ...prev,
          status: 'error',
          errorCode: result.code,
          errorMessage: result.message,
          guardrailIssues: result.issues,
        }));
        return;
      }

      const actionLabel = `AI Patch ${targetLabel}`;
      const applyResult = commitPatch(result.data.patch, actionLabel);
      appendLog(actionLabel, applyResult);

      if (!applyResult.ok) {
        setLastPatchSummary('Zod validation blocked generated patch');
        updatePatchMessage((prev) => ({
          ...prev,
          status: 'error',
          model: result.data.model,
          usage: result.data.usage,
          guardrailIssues: applyResult.issues,
          errorCode: 'DOCUMENT_VALIDATION_FAILED',
          errorMessage:
            applyResult.issues[0]?.message ??
            'Generated patch failed document validation',
        }));
        return;
      }

      const patchSummary = formatPatchSummary(result.data.patch);
      updatePatchMessage((prev) => ({
        ...prev,
        status: 'done',
        model: result.data.model,
        patchOpCount: result.data.patch.length,
        patchSummary,
        validationStatus:
          result.data.repairAttempts > 0 ? 'repaired' : 'first_pass',
        repairAttempts: result.data.repairAttempts,
        guardrailIssues: result.data.repairedFromIssues,
        latencyMs: result.data.latencyMs,
        usage: result.data.usage,
      }));
    },
    [sourceMode, isBusy, appendLog, commitPatch],
  );

  const handleCopilotSubmit = useCallback(
    (prompt: string) => {
      if (selectedDraftComponent && selectedDraftIndex >= 0) {
        void handleGenerateComponentPatch(prompt, {
          component: selectedDraftComponent,
          index: selectedDraftIndex,
        });
        return;
      }
      void handleGeneratePage(prompt);
    },
    [
      selectedDraftComponent,
      selectedDraftIndex,
      handleGenerateComponentPatch,
      handleGeneratePage,
    ],
  );

  const handleQuickAddComponent = (componentType: ComponentType) => {
    if (sourceMode !== 'draft' || isBusy) return;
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
    if (sourceMode !== 'draft' || isBusy) return;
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
    <div
      data-workspace-mode="studio"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-zinc-100 text-zinc-900"
    >
      {/* Studio 頁面次級工具列 */}
      <div
        role="region"
        aria-label="Studio workspace controls"
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50/90 px-4 py-2 sm:px-6"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-zinc-900">
                {displayTitle}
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
              disabled={!canUndo || sourceMode !== 'draft' || isBusy}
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
              disabled={!canRedo || sourceMode !== 'draft' || isBusy}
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
                disabled={isBusy}
                aria-pressed={sourceMode === mode}
                onClick={() => setSourceMode(mode)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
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
            ) : hasUnsavedChanges || hasPendingJsonEdit ? (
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
              disabled={
                (!hasUnsavedChanges && !hasPendingJsonEdit) ||
                isBusy ||
                saveState.status === 'saving'
              }
              onClick={() => {
                void handleSaveDraft();
              }}
              title={
                hasUnsavedChanges || hasPendingJsonEdit
                  ? 'Save draft changes to Redis (Cmd/Ctrl + S)'
                  : 'All draft changes saved'
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                hasUnsavedChanges || hasPendingJsonEdit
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

            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handlePublishPage();
              }}
              title={
                hasPendingPublish
                  ? 'Save latest draft and publish locked snapshot'
                  : 'Re-publish current draft snapshot'
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                hasPendingPublish
                  ? 'bg-zinc-900 text-white shadow-2xs hover:bg-emerald-600'
                  : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              }`}
            >
              {isPublishing ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Publishing...
                </>
              ) : (
                <>
                  <Rocket className="size-3.5" aria-hidden />
                  Publish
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
      </div>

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
            {/* AI 串流整頁生成 / 單組件局部 Patch 面板 */}
            <AiChatPanel
              sourceMode={sourceMode}
              isGenerating={isGenerating}
              messages={chatMessages}
              selectedTarget={selectedPatchTarget}
              onGenerate={handleCopilotSubmit}
              onStop={handleStopGenerate}
              onClearSelection={() => setSelectedComponentId(null)}
            />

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
                      disabled={sourceMode !== 'draft' || isBusy}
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
                  No components yet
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
            onApplyPageDocument={handleInspectorApplyPageDocument}
            onLogBlockedValidation={appendBlockedLog}
            onRemoveComponent={handleRemoveComponent}
            registerFlushPending={registerFlushPending}
            onPendingChange={setHasPendingJsonEdit}
          />
        </div>
      </div>

      {studioToast ? (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-4 bottom-4 z-50 flex w-[min(360px,calc(100vw-2rem))] items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-lg ${
            studioToast.tone === 'success'
              ? 'border-emerald-200 bg-white text-zinc-900'
              : 'border-rose-200 bg-rose-50 text-rose-950'
          }`}
        >
          {studioToast.tone === 'success' ? (
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0 text-emerald-600"
              aria-hidden
            />
          ) : (
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-rose-600"
              aria-hidden
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">{studioToast.title}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-600">
              {studioToast.detail}
            </p>
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setStudioToast(null)}
            className="rounded p-0.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
