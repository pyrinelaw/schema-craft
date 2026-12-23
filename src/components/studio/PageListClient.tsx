'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Eye,
  FileJson,
  Layers,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  CreatePageModal,
  type CreatePageModalMode,
} from '@/components/studio/CreatePageModal';
import { deletePageRequest, resetDemoDataRequest } from '@/lib/pages-client';
import type { PageDocument, PageStatus } from '@/schemas/page';

type StatusFilter = 'all' | PageStatus;

type PendingConfirmation =
  | { readonly kind: 'reset-seed' }
  | { readonly kind: 'delete-page'; readonly page: PageDocument };

export type PageListClientProps = {
  readonly initialPages: readonly PageDocument[];
  readonly skippedPageIds: readonly string[];
};

function formatUtcTimestamp(isoString: string): string {
  const parsedMs = Date.parse(isoString);
  if (Number.isNaN(parsedMs)) return isoString;
  return `${new Date(parsedMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/**
 * 首頁 Page List 互動工作台入口：
 * 展示所有經 Zod 驗證的頁面資產、提供狀態篩選、搜尋、新建空白頁、
 * 導入 Schema JSON 與一鍵進入 Builder Studio / Preview。
 */
export function PageListClient({
  initialPages,
  skippedPageIds,
}: PageListClientProps) {
  const router = useRouter();
  const [pages, setPages] = useState<readonly PageDocument[]>(initialPages);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [modalMode, setModalMode] = useState<CreatePageModalMode | null>(null);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null);
  const [isMutating, setIsMutating] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const actionAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      actionAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!pendingConfirmation) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isMutating) {
        setPendingConfirmation(null);
        setActionError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pendingConfirmation, isMutating]);

  const counts = useMemo(() => {
    const published = pages.filter((page) => page.status === 'published').length;
    const draft = pages.length - published;
    return { all: pages.length, published, draft };
  }, [pages]);

  const filteredPages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return pages.filter((page) => {
      if (statusFilter !== 'all' && page.status !== statusFilter) {
        return false;
      }
      if (!query) return true;
      const componentMatch = page.draftComponents.some((component) =>
        component.type.toLowerCase().includes(query),
      );
      return (
        page.title.toLowerCase().includes(query) ||
        page.id.toLowerCase().includes(query) ||
        componentMatch
      );
    });
  }, [pages, statusFilter, searchQuery]);

  const existingPageIds = useMemo(() => pages.map((page) => page.id), [pages]);

  const handlePageCreated = (createdPage: PageDocument) => {
    setPages((prev) => [createdPage, ...prev]);
    setModalMode(null);
    router.push(`/studio/${encodeURIComponent(createdPage.id)}`);
    router.refresh();
  };

  const handleMcpPageSynced = (syncedPage: PageDocument) => {
    setPages((prev) => {
      const remaining = prev.filter((item) => item.id !== syncedPage.id);
      return [syncedPage, ...remaining];
    });
    setStatusNotice(`Generated "${syncedPage.title}" (/${syncedPage.id}) via /api/mcp.`);
    router.refresh();
  };

  const handleOpenPageStudio = (pageId: string) => {
    setModalMode(null);
    router.push(`/studio/${encodeURIComponent(pageId)}`);
  };

  const handleCloseConfirmation = () => {
    if (isMutating) return;
    setPendingConfirmation(null);
    setActionError(null);
  };

  const handleConfirmAction = async () => {
    if (!pendingConfirmation || isMutating) return;

    actionAbortControllerRef.current?.abort();
    const controller = new AbortController();
    actionAbortControllerRef.current = controller;
    setIsMutating(true);
    setActionError(null);

    if (pendingConfirmation.kind === 'reset-seed') {
      const result = await resetDemoDataRequest({ signal: controller.signal });
      if (actionAbortControllerRef.current === controller) {
        actionAbortControllerRef.current = null;
      }
      if (!result.ok) {
        if (result.aborted) return;
        setActionError(result.message);
        setIsMutating(false);
        return;
      }

      setPages(result.data.pages);
      setStatusFilter('all');
      setSearchQuery('');
      setPendingConfirmation(null);
      setIsMutating(false);
      setStatusNotice(`Demo data reset (${result.data.count} showcase pages restored).`);
      router.refresh();
      return;
    }

    const targetPage = pendingConfirmation.page;
    const result = await deletePageRequest(targetPage.id, {
      signal: controller.signal,
    });
    if (actionAbortControllerRef.current === controller) {
      actionAbortControllerRef.current = null;
    }
    if (!result.ok) {
      if (result.aborted) return;
      setActionError(result.message);
      setIsMutating(false);
      return;
    }

    setPages((prev) => prev.filter((item) => item.id !== targetPage.id));
    setPendingConfirmation(null);
    setIsMutating(false);
    setStatusNotice(`Deleted "${targetPage.title}" (/${targetPage.id}).`);
    router.refresh();
  };

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 text-zinc-900">
      {/* 主體內容 */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {/* 頁首標題與主操作 */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">Pages</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Manage, preview, and compose storefront pages backed by deterministic Zod schemas.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-600">
              <span className="rounded-full bg-white px-2.5 py-1 font-medium ring-1 ring-zinc-200">
                {counts.all} Pages
              </span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700 ring-1 ring-emerald-200">
                {counts.published} Published
              </span>
              <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700 ring-1 ring-amber-200">
                {counts.draft} Draft
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setPendingConfirmation({ kind: 'reset-seed' });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 shadow-2xs transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
            >
              <RotateCcw className="size-3.5" aria-hidden />
              Reset Demo Data
            </button>
            <button
              type="button"
              onClick={() => setModalMode('blank')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 shadow-2xs transition-colors hover:bg-zinc-50"
            >
              <Plus className="size-3.5" aria-hidden />
              New Blank Page
            </button>
            <button
              type="button"
              onClick={() => setModalMode('import')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 shadow-2xs transition-colors hover:bg-zinc-50"
            >
              <FileJson className="size-3.5" aria-hidden />
              Import Schema JSON
            </button>
            <button
              type="button"
              onClick={() => setModalMode('mcp')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-zinc-800"
            >
              <Plug className="size-3.5" aria-hidden />
              Generate via MCP
            </button>
          </div>
        </div>

        {statusNotice ? (
          <div
            role="status"
            className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden />
              {statusNotice}
            </span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-emerald-700 transition-colors hover:bg-emerald-100"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : null}

        {skippedPageIds.length > 0 ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
            Some Redis page records failed Zod validation and were safely skipped:
            <span className="ml-1 font-mono">{skippedPageIds.join(', ')}</span>
          </div>
        ) : null}

        {/* 篩選列與搜尋 */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Filter pages by status"
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1"
          >
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'published', label: `Published (${counts.published})` },
                { id: 'draft', label: `Drafts (${counts.draft})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-zinc-400"
              aria-hidden
            />
            <input
              type="search"
              aria-label="Search pages"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search pages, slugs, or components..."
              className="w-full rounded-xl border border-zinc-200 bg-white py-2 pr-3 pl-9 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* 頁面列表卡片區 */}
        <section aria-label="Storefront pages" className="mt-4">
          {filteredPages.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-16 text-center">
              <Layers className="size-8 text-zinc-300" aria-hidden />
              <h2 className="mt-3 text-sm font-semibold text-zinc-800">
                No matching pages found
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                Try adjusting your status filter or search query, or create a new page above.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xs">
              <div className="hidden grid-cols-[minmax(0,1.3fr)_110px_minmax(0,1.5fr)_170px_270px] items-center gap-4 border-b border-zinc-200 bg-zinc-50/80 px-5 py-3 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase lg:grid">
                <span>Name</span>
                <span>Status</span>
                <span>Schema &amp; Components</span>
                <span>Last Updated</span>
                <span className="text-right">Actions</span>
              </div>

              <ul className="divide-y divide-zinc-200">
                {filteredPages.map((page) => {
                  const uniqueTypes = Array.from(
                    new Set(page.draftComponents.map((component) => component.type)),
                  );

                  return (
                    <li
                      key={page.id}
                      data-page-id={page.id}
                      className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-zinc-50/60 lg:grid lg:grid-cols-[minmax(0,1.3fr)_110px_minmax(0,1.5fr)_170px_270px] lg:items-center"
                    >
                      {/* 名稱與 Slug */}
                      <div className="min-w-0">
                        <Link
                          href={`/studio/${encodeURIComponent(page.id)}`}
                          className="block truncate text-sm font-semibold text-zinc-900 hover:text-indigo-600"
                        >
                          {page.title}
                        </Link>
                        <p className="mt-0.5 truncate font-mono text-xs text-zinc-500">
                          /{page.id}
                        </p>
                      </div>

                      {/* 狀態標籤 */}
                      <div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                            page.status === 'published'
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                              : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                          }`}
                        >
                          <CheckCircle2 className="size-3" aria-hidden />
                          {page.status}
                        </span>
                      </div>

                      {/* Schema 與組件清單 */}
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <ShieldCheck className="size-3.5" aria-hidden />
                            Zod Verified
                          </span>
                          <span className="text-zinc-300">·</span>
                          <span className="text-zinc-600">
                            {page.draftComponents.length} Components
                          </span>
                        </div>
                        {uniqueTypes.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {uniqueTypes.map((type) => (
                              <span
                                key={type}
                                className="rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600"
                              >
                                {type}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-zinc-400">Blank canvas</span>
                        )}
                      </div>

                      {/* 更新時間 */}
                      <div className="font-mono text-xs text-zinc-500">
                        {formatUtcTimestamp(page.updatedAt)}
                      </div>

                      {/* 操作按鈕 */}
                      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        <Link
                          href={`/studio/${encodeURIComponent(page.id)}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
                        >
                          <Pencil className="size-3.5" aria-hidden />
                          Edit in Studio
                        </Link>
                        <Link
                          href={`/preview/${encodeURIComponent(page.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
                        >
                          <Eye className="size-3.5" aria-hidden />
                          Preview
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setPendingConfirmation({ kind: 'delete-page', page });
                          }}
                          aria-label={`Delete page ${page.title}`}
                          title={`Delete ${page.title}`}
                          className="inline-flex items-center justify-center rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="size-3.5" aria-hidden />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      </main>

      {/* 頁尾狀態列（保留 /api/health 檢查入口） */}
      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-zinc-500 sm:px-6">
          <span>SchemaCraft · Zod Schema Integrity: 100% Validated</span>
          <a
            href="/api/health"
            className="inline-flex items-center gap-1.5 font-medium text-zinc-600 transition-colors hover:text-zinc-900"
          >
            <Activity className="size-3.5" aria-hidden />
            Redis Health
          </a>
        </div>
      </footer>

      {modalMode !== null ? (
        <CreatePageModal
          initialMode={modalMode}
          existingPageIds={existingPageIds}
          onClose={() => setModalMode(null)}
          onCreated={handlePageCreated}
          onSyncedPage={handleMcpPageSynced}
          onOpenPageStudio={handleOpenPageStudio}
        />
      ) : null}

      {pendingConfirmation !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-page-action-title"
          onClick={handleCloseConfirmation}
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl"
          >
            <h2
              id="confirm-page-action-title"
              className="text-base font-semibold text-zinc-900"
            >
              {pendingConfirmation.kind === 'reset-seed'
                ? 'Reset Demo Data?'
                : `Delete "${pendingConfirmation.page.title}"?`}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-600">
              {pendingConfirmation.kind === 'reset-seed'
                ? 'This will restore the default showcase pages in Redis and remove any custom pages or unsaved overrides. This action cannot be undone.'
                : `Page /${pendingConfirmation.page.id} and its stored draft and published schemas will be permanently removed from Redis.`}
            </p>

            {actionError ? (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{actionError}</span>
              </div>
            ) : null}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isMutating}
                onClick={handleCloseConfirmation}
                className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={() => {
                  void handleConfirmAction();
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60 ${
                  pendingConfirmation.kind === 'delete-page'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {isMutating ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Processing...
                  </>
                ) : pendingConfirmation.kind === 'reset-seed' ? (
                  'Reset Demo Data'
                ) : (
                  'Delete Page'
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
