'use client';

import { useCallback, useEffect, useReducer } from 'react';
import {
  applyValidatedPatch,
  diffDocumentWithPatches,
  type JsonPatchOperation,
  type PatchApplyResult,
} from '@/lib/patch';
import type { PageDocument } from '@/schemas/page';

const MAX_HISTORY_ENTRIES = 50;

export type PatchHistoryEntry = {
  readonly id: string;
  readonly label: string;
  readonly patch: readonly JsonPatchOperation[];
  readonly inversePatch: readonly JsonPatchOperation[];
  readonly timestamp: string;
};

export type PatchHistoryState = {
  readonly present: PageDocument;
  readonly past: readonly PatchHistoryEntry[];
  readonly future: readonly PatchHistoryEntry[];
  readonly revision: number;
};

export type PatchHistoryAction =
  | {
      readonly type: 'COMMIT';
      readonly nextDocument: PageDocument;
      readonly patch: readonly JsonPatchOperation[];
      readonly inversePatch: readonly JsonPatchOperation[];
      readonly label: string;
    }
  | { readonly type: 'UNDO' }
  | { readonly type: 'REDO' }
  | { readonly type: 'RESET'; readonly nextDocument: PageDocument }
  | {
      readonly type: 'SYNC_PUBLISHED';
      readonly status: PageDocument['status'];
      readonly publishedComponents: PageDocument['publishedComponents'];
      readonly updatedAt: PageDocument['updatedAt'];
    };

export function createInitialPatchHistoryState(
  initialDocument: PageDocument,
): PatchHistoryState {
  return {
    present: initialDocument,
    past: [],
    future: [],
    revision: 0,
  };
}

function createHistoryEntryId(revision: number): string {
  return `hist_${revision}_${Date.now().toString(36)}`;
}

export function patchHistoryReducer(
  state: PatchHistoryState,
  action: PatchHistoryAction,
): PatchHistoryState {
  switch (action.type) {
    case 'COMMIT': {
      if (action.patch.length === 0) {
        return state;
      }

      const nextRevision = state.revision + 1;
      const entry: PatchHistoryEntry = {
        id: createHistoryEntryId(nextRevision),
        label: action.label,
        patch: action.patch,
        inversePatch: action.inversePatch,
        timestamp: new Date().toLocaleTimeString('en-GB', { hour12: false }),
      };

      const nextPast = [...state.past, entry].slice(-MAX_HISTORY_ENTRIES);

      return {
        present: action.nextDocument,
        past: nextPast,
        future: [],
        revision: nextRevision,
      };
    }

    case 'UNDO': {
      if (state.past.length === 0) {
        return state;
      }

      const targetEntry = state.past[state.past.length - 1];
      const result = applyValidatedPatch(state.present, targetEntry.inversePatch);
      if (!result.ok) {
        return state;
      }

      return {
        present: result.document,
        past: state.past.slice(0, -1),
        future: [targetEntry, ...state.future].slice(0, MAX_HISTORY_ENTRIES),
        revision: state.revision + 1,
      };
    }

    case 'REDO': {
      if (state.future.length === 0) {
        return state;
      }

      const [targetEntry, ...remainingFuture] = state.future;
      const result = applyValidatedPatch(state.present, targetEntry.patch);
      if (!result.ok) {
        return state;
      }

      return {
        present: result.document,
        past: [...state.past, targetEntry].slice(-MAX_HISTORY_ENTRIES),
        future: remainingFuture,
        revision: state.revision + 1,
      };
    }

    case 'RESET': {
      return {
        present: action.nextDocument,
        past: [],
        future: [],
        revision: state.revision + 1,
      };
    }

    case 'SYNC_PUBLISHED': {
      return {
        ...state,
        present: {
          ...state.present,
          status: action.status,
          publishedComponents: action.publishedComponents,
          updatedAt: action.updatedAt,
        },
      };
    }

    default: {
      const exhaustiveCheck: never = action;
      return exhaustiveCheck;
    }
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLSelectElement) return true;
  return target.isContentEditable || target.closest('[contenteditable="true"]') !== null;
}

export type UsePatchHistoryOptions = {
  readonly enableShortcuts?: boolean;
  readonly onUndo?: (entry: PatchHistoryEntry) => void;
  readonly onRedo?: (entry: PatchHistoryEntry) => void;
};

/**
 * 維護 RFC 6902 `past` / `future` 補丁歷史棧的 Hook：
 * - 所有狀態前進／撤銷／重做皆通過 `applyValidatedPatch` 與 `PageDocumentSchema.safeParse()`。
 * - 支援工具列點擊與全局快捷鍵 `Cmd/Ctrl + Z`、`Cmd/Ctrl + Shift + Z`（Windows 含 `Ctrl + Y`），
 *   當焦點位於輸入框／代碼編輯器時自動保留瀏覽器原生文字撤銷。
 */
export function usePatchHistory(
  initialDocument: PageDocument,
  options?: UsePatchHistoryOptions,
) {
  const enableShortcuts = options?.enableShortcuts ?? true;
  const onUndoCallback = options?.onUndo;
  const onRedoCallback = options?.onRedo;

  const [state, dispatch] = useReducer(
    patchHistoryReducer,
    initialDocument,
    createInitialPatchHistoryState,
  );

  const commitPatch = useCallback(
    (rawPatches: unknown, label: string): PatchApplyResult => {
      const result = applyValidatedPatch(state.present, rawPatches);
      if (result.ok && result.patch.length > 0) {
        dispatch({
          type: 'COMMIT',
          nextDocument: result.document,
          patch: result.patch,
          inversePatch: result.inversePatch,
          label,
        });
      }
      return result;
    },
    [state.present],
  );

  const commitDocument = useCallback(
    (candidateDoc: unknown, label: string): PatchApplyResult => {
      const result = diffDocumentWithPatches(state.present, candidateDoc);
      if (result.ok && result.patch.length > 0) {
        dispatch({
          type: 'COMMIT',
          nextDocument: result.document,
          patch: result.patch,
          inversePatch: result.inversePatch,
          label,
        });
      }
      return result;
    },
    [state.present],
  );

  const undo = useCallback(() => {
    const targetEntry = state.past[state.past.length - 1];
    if (!targetEntry) return;
    dispatch({ type: 'UNDO' });
    onUndoCallback?.(targetEntry);
  }, [state.past, onUndoCallback]);

  const redo = useCallback(() => {
    const targetEntry = state.future[0];
    if (!targetEntry) return;
    dispatch({ type: 'REDO' });
    onRedoCallback?.(targetEntry);
  }, [state.future, onRedoCallback]);

  const reset = useCallback((nextDocument: PageDocument) => {
    dispatch({ type: 'RESET', nextDocument });
  }, []);

  const syncPublishedSnapshot = useCallback((publishedPage: PageDocument) => {
    dispatch({
      type: 'SYNC_PUBLISHED',
      status: publishedPage.status,
      publishedComponents: publishedPage.publishedComponents,
      updatedAt: publishedPage.updatedAt,
    });
  }, []);

  useEffect(() => {
    if (!enableShortcuts) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isEditableElement(event.target)) return;

      const hasModifier = (event.metaKey || event.ctrlKey) && !event.altKey;
      if (!hasModifier) return;

      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enableShortcuts, undo, redo]);

  return {
    page: state.present,
    past: state.past,
    future: state.future,
    revision: state.revision,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undoCount: state.past.length,
    redoCount: state.future.length,
    lastActionLabel: state.past[state.past.length - 1]?.label ?? null,
    commitPatch,
    commitDocument,
    undo,
    redo,
    reset,
    syncPublishedSnapshot,
  };
}
