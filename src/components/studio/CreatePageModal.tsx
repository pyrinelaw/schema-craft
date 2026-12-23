'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileJson,
  FilePlus2,
  Loader2,
  Plug,
  Upload,
  X,
} from 'lucide-react';
import { McpGenerateTab } from '@/components/studio/McpGenerateTab';
import { handleCodeEditorTabKeyDown } from '@/lib/code-editor';
import { createPageRequest } from '@/lib/pages-client';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { PageDocumentSchema, type PageDocument } from '@/schemas/page';
import { getComponentRegistryEntry } from '@/schemas/registry';

export type CreatePageModalMode = 'blank' | 'import' | 'mcp';

export type CreatePageModalProps = {
  readonly initialMode: CreatePageModalMode;
  readonly existingPageIds: readonly string[];
  readonly onClose: () => void;
  readonly onCreated: (page: PageDocument) => void;
  readonly onSyncedPage?: (page: PageDocument) => void;
  readonly onOpenPageStudio?: (pageId: string) => void;
};

const MAX_IMPORT_BYTES = 1024 * 1024; // 1MB

function toKebabSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function buildSampleImportJson(existingPageIds: readonly string[]): string {
  const existingSet = new Set(existingPageIds);
  let candidateId = 'holiday-campaign-2027';
  let suffix = 2;
  while (existingSet.has(candidateId)) {
    candidateId = `holiday-campaign-2027-${suffix}`;
    suffix += 1;
  }

  const bannerEntry = getComponentRegistryEntry('Banner');
  const couponEntry = getComponentRegistryEntry('CouponList');

  const sample: PageDocument = {
    id: candidateId,
    title: 'Imported Holiday Special',
    status: 'draft',
    updatedAt: '2026-12-17T00:00:00.000Z',
    draftComponents: [
      {
        id: 'cmp_banner_01',
        type: 'Banner',
        props: {
          ...bannerEntry.defaultProps,
          title: 'HOLIDAY SPECIAL SALE',
          subtitle: 'Up to 50% OFF sitewide for a limited time',
        },
      },
      {
        id: 'cmp_coupon_01',
        type: 'CouponList',
        props: couponEntry.defaultProps,
      },
    ],
    publishedComponents: [],
  };

  return JSON.stringify(sample, null, 2);
}

/**
 * 新建空白頁 / 導入 Schema JSON 彈窗：
 * - 內建即時 `PageDocumentSchema.safeParse()` 與重複 ID 檢查。
 * - 支援貼上 JSON 或上傳 `.json` 檔案，驗證通過後寫入並跳轉 Builder Studio。
 */
export function CreatePageModal({
  initialMode,
  existingPageIds,
  onClose,
  onCreated,
  onSyncedPage,
  onOpenPageStudio,
}: CreatePageModalProps) {
  const [mode, setMode] = useState<CreatePageModalMode>(initialMode);
  const [isMcpBusy, setIsMcpBusy] = useState<boolean>(false);
  const [previewTimestamp] = useState<string>(() => new Date().toISOString());

  // Blank page form state
  const [title, setTitle] = useState<string>('');
  const [slug, setSlug] = useState<string>('');
  const [hasCustomSlug, setHasCustomSlug] = useState<boolean>(false);
  const [includeStarterBanner, setIncludeStarterBanner] = useState<boolean>(false);

  // Import JSON state
  const [jsonText, setJsonText] = useState<string>('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const submitAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      submitAbortControllerRef.current?.abort();
    };
  }, []);

  const isModalBusy = isSubmitting || isMcpBusy;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isModalBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isModalBusy, onClose]);

  const existingIdSet = useMemo(() => new Set(existingPageIds), [existingPageIds]);

  const blankValidation = useMemo(():
    | { readonly ok: true; readonly document: PageDocument }
    | { readonly ok: false; readonly issues: readonly ValidationIssue[] } => {
    const bannerEntry = getComponentRegistryEntry('Banner');
    const candidate = {
      id: slug.trim(),
      title: title.trim(),
      status: 'draft' as const,
      updatedAt: previewTimestamp,
      draftComponents: includeStarterBanner
        ? [
            {
              id: 'cmp_banner_01',
              type: 'Banner' as const,
              props: bannerEntry.defaultProps,
            },
          ]
        : [],
      publishedComponents: [],
    };

    const parsed = PageDocumentSchema.safeParse(candidate);
    if (!parsed.success) {
      return { ok: false, issues: formatZodIssues(parsed.error) };
    }

    if (existingIdSet.has(parsed.data.id)) {
      return {
        ok: false,
        issues: [
          {
            path: 'id',
            message: `Page ID "${parsed.data.id}" already exists`,
          },
        ],
      };
    }

    return { ok: true, document: parsed.data };
  }, [slug, title, previewTimestamp, includeStarterBanner, existingIdSet]);

  const importValidation = useMemo(():
    | { readonly ok: true; readonly document: PageDocument }
    | {
        readonly ok: false;
        readonly parseError: string | null;
        readonly issues: readonly ValidationIssue[];
      } => {
    const trimmed = jsonText.trim();
    if (!trimmed) {
      return {
        ok: false,
        parseError: null,
        issues: [{ path: '(input)', message: 'Paste Schema JSON or upload a .json file' }],
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch (error) {
      return {
        ok: false,
        parseError: error instanceof Error ? error.message : 'Invalid JSON syntax',
        issues: [],
      };
    }

    const parsed = PageDocumentSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return { ok: false, parseError: null, issues: formatZodIssues(parsed.error) };
    }

    if (existingIdSet.has(parsed.data.id)) {
      return {
        ok: false,
        parseError: null,
        issues: [
          {
            path: 'id',
            message: `Page ID "${parsed.data.id}" already exists`,
          },
        ],
      };
    }

    return { ok: true, document: parsed.data };
  }, [jsonText, existingIdSet]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    setServerError(null);
    if (!hasCustomSlug) {
      setSlug(toKebabSlug(nextTitle));
    }
  };

  const handleSlugChange = (nextSlug: string) => {
    setHasCustomSlug(true);
    setSlug(nextSlug);
    setServerError(null);
  };

  const handleLoadJsonFile = async (file: File) => {
    setServerError(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setServerError('JSON file size cannot exceed 1MB');
      return;
    }
    try {
      const content = await file.text();
      setUploadedFileName(file.name);
      setJsonText(content);
    } catch {
      setServerError('Unable to read the selected file');
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    const targetValidation = mode === 'blank' ? blankValidation : importValidation;
    if (!targetValidation.ok) return;

    submitAbortControllerRef.current?.abort();
    const controller = new AbortController();
    submitAbortControllerRef.current = controller;
    setIsSubmitting(true);
    setServerError(null);

    const result = await createPageRequest(targetValidation.document, {
      signal: controller.signal,
    });

    if (submitAbortControllerRef.current === controller) {
      submitAbortControllerRef.current = null;
    }

    if (!result.ok) {
      if (result.aborted) return;
      setServerError(result.message);
      setIsSubmitting(false);
      return;
    }

    onCreated(result.data.page);
  };

  const canSubmit =
    !isSubmitting &&
    (mode === 'blank' ? blankValidation.ok : importValidation.ok);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-page-modal-title"
      onClick={() => {
        if (!isModalBusy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[calc(100vh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
      >
        {/* Modal Header */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-zinc-200 px-6 py-4">
          <div>
            <h2
              id="create-page-modal-title"
              className="text-base font-semibold text-zinc-900"
            >
              {mode === 'blank'
                ? 'Create New Storefront Page'
                : mode === 'import'
                  ? 'Import & Validate Schema JSON'
                  : 'Generate via MCP Server'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {mode === 'blank'
                ? 'Create a blank page matching PageDocumentSchema and open it in Studio.'
                : mode === 'import'
                  ? 'Upload or paste page JSON; it must pass Zod PageDocumentSchema.safeParse() before importing.'
                  : 'Invoke POST /api/mcp (tools/call: generate_storefront_page) using Streamable HTTP JSON-RPC 2.0.'}
            </p>
          </div>
          <button
            type="button"
            disabled={isModalBusy}
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50"
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>

        {/* Mode Switch Tabs */}
        <div className="flex shrink-0 flex-wrap border-b border-zinc-200 bg-zinc-50 px-6">
          <button
            type="button"
            disabled={isModalBusy}
            onClick={() => {
              setMode('blank');
              setServerError(null);
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
              mode === 'blank'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <FilePlus2 className="size-3.5" aria-hidden />
            New Blank Page
          </button>
          <button
            type="button"
            disabled={isModalBusy}
            onClick={() => {
              setMode('import');
              setServerError(null);
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
              mode === 'import'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <FileJson className="size-3.5" aria-hidden />
            Import Schema JSON
          </button>
          <button
            type="button"
            disabled={isModalBusy}
            onClick={() => {
              setMode('mcp');
              setServerError(null);
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
              mode === 'mcp'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <Plug className="size-3.5" aria-hidden />
            Generate via MCP
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {mode === 'mcp' ? (
            <McpGenerateTab
              existingPageIds={existingPageIds}
              onBusyChange={setIsMcpBusy}
              onClose={onClose}
              onSyncedPage={onSyncedPage}
              onOpenPageStudio={(pageId) => {
                if (onOpenPageStudio) {
                  onOpenPageStudio(pageId);
                } else {
                  onClose();
                }
              }}
            />
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {mode === 'blank' ? (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="new-page-title"
                  className="block text-xs font-medium text-zinc-700"
                >
                  Page Title
                </label>
                <input
                  id="new-page-title"
                  type="text"
                  autoFocus
                  value={title}
                  onChange={(event) => handleTitleChange(event.target.value)}
                  placeholder="e.g. Spring Collection 2027"
                  className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-page-slug"
                  className="block text-xs font-medium text-zinc-700"
                >
                  Page ID / URL Slug
                </label>
                <div className="mt-1.5 flex items-center rounded-lg border border-zinc-300 bg-zinc-50/50 focus-within:border-indigo-500 focus-within:bg-white">
                  <span className="border-r border-zinc-200 px-3 py-2 font-mono text-xs text-zinc-400">
                    /studio/
                  </span>
                  <input
                    id="new-page-slug"
                    type="text"
                    value={slug}
                    onChange={(event) => handleSlugChange(event.target.value)}
                    placeholder="spring-collection-2027"
                    className="w-full bg-transparent px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                  />
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Lowercase letters, numbers, and hyphens only (kebab-case).
                </p>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 text-xs text-zinc-700">
                <input
                  type="checkbox"
                  checked={includeStarterBanner}
                  onChange={(event) => setIncludeStarterBanner(event.target.checked)}
                  className="size-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Include a starter Banner component (leave unchecked for a blank canvas)</span>
              </label>

              {title.length > 0 || slug.length > 0 ? (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    blankValidation.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {blankValidation.ok ? (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="size-3.5" aria-hidden />
                      PageDocumentSchema.safeParse() passed — ready to create page
                    </span>
                  ) : (
                    <ul className="space-y-0.5 font-mono text-[11px]">
                      {blankValidation.issues.map((issue, index) => (
                        <li key={`${issue.path}-${index}`}>
                          {issue.path}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {/* Drag & drop .json uploader */}
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  const file = event.dataTransfer.files[0];
                  if (file) {
                    void handleLoadJsonFile(file);
                  }
                }}
                className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4 text-center transition-colors ${
                  isDragging
                    ? 'border-indigo-500 bg-indigo-50/50'
                    : 'border-zinc-300 bg-zinc-50/70'
                }`}
              >
                <Upload className="size-5 text-zinc-400" aria-hidden />
                <p className="mt-1.5 text-xs text-zinc-600">
                  Drag &amp; drop a <code className="font-mono">.json</code> file here, or{' '}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="font-medium text-indigo-600 underline-offset-2 hover:underline"
                  >
                    browse local files
                  </button>
                </p>
                {uploadedFileName ? (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] text-emerald-700 ring-1 ring-emerald-200">
                    <CheckCircle2 className="size-3" aria-hidden />
                    {uploadedFileName}
                  </span>
                ) : null}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                      void handleLoadJsonFile(file);
                    }
                  }}
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="import-schema-json-textarea"
                    className="text-xs font-medium text-zinc-700"
                  >
                    Paste PageDocument JSON
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedFileName(null);
                      setServerError(null);
                      setJsonText(buildSampleImportJson(existingPageIds));
                    }}
                    className="rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
                  >
                    Load Valid Sample
                  </button>
                </div>

                <textarea
                  id="import-schema-json-textarea"
                  spellCheck={false}
                  rows={9}
                  value={jsonText}
                  onChange={(event) => {
                    setJsonText(event.target.value);
                    setServerError(null);
                  }}
                  onKeyDown={(event) =>
                    handleCodeEditorTabKeyDown(event, (nextText) => {
                      setJsonText(nextText);
                      setServerError(null);
                    })
                  }
                  placeholder='{ "id": "spring-sale", "title": "...", "status": "draft", "updatedAt": "...", "draftComponents": [] }'
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {/* Live Zod diagnostics for Import JSON */}
              {jsonText.trim().length > 0 ? (
                <div
                  data-testid="import-zod-status"
                  className={`max-h-32 overflow-y-auto rounded-lg border px-3 py-2 text-xs ${
                    importValidation.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {importValidation.ok ? (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                      Zod Validation: SUCCESS · safeParse() passed (
                      {importValidation.document.draftComponents.length}{' '}
                      components)
                    </span>
                  ) : importValidation.parseError ? (
                    <p className="font-mono text-[11px]">
                      JSON Syntax Error: {importValidation.parseError}
                    </p>
                  ) : (
                    <ul className="space-y-0.5 font-mono text-[11px]">
                      {importValidation.issues.map((issue, index) => (
                        <li key={`${issue.path}-${index}`}>
                          {issue.path}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {serverError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{serverError}</span>
            </div>
          ) : null}

          <footer className="flex items-center justify-end gap-2.5 border-t border-zinc-100 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Saving...
                </>
              ) : mode === 'blank' ? (
                'Create & Open Studio'
              ) : (
                'Import & Open Studio'
              )}
            </button>
          </footer>
        </form>
          )}
        </div>
      </div>
    </div>
  );
}
