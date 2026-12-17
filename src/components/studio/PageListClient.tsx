'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Eye,
  FileJson,
  Layers,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import {
  CreatePageModal,
  type CreatePageModalMode,
} from '@/components/studio/CreatePageModal';
import type { PageDocument, PageStatus } from '@/schemas/page';

type StatusFilter = 'all' | PageStatus;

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

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-900">
      {/* 頂部導航欄 */}
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <BrandLogo size="sm" subtitle={undefined} />

          <nav aria-label="Primary navigation" className="flex items-center gap-1.5">
            <Link
              href="/"
              aria-current="page"
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white"
            >
              Page List
            </Link>
            {pages[0] ? (
              <Link
                href={`/studio/${encodeURIComponent(pages[0].id)}`}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
              >
                Builder Studio
              </Link>
            ) : null}
          </nav>
        </div>
      </header>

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
              onClick={() => setModalMode('blank')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 shadow-2xs transition-colors hover:bg-zinc-50"
            >
              <Plus className="size-3.5" aria-hidden />
              New Blank Page
            </button>
            <button
              type="button"
              onClick={() => setModalMode('import')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-zinc-800"
            >
              <FileJson className="size-3.5" aria-hidden />
              Import Schema JSON
            </button>
          </div>
        </div>

        {skippedPageIds.length > 0 ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
            部分 Redis 頁面紀錄未通過 Zod 校驗已安全略過：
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
                找不到符合條件的頁面
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                請調整狀態篩選／搜尋關鍵字，或點擊右上方建立新頁面。
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xs">
              <div className="hidden grid-cols-[minmax(0,1.4fr)_120px_minmax(0,1.6fr)_180px_230px] items-center gap-4 border-b border-zinc-200 bg-zinc-50/80 px-5 py-3 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase lg:grid">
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
                      className="flex flex-col gap-4 px-5 py-4 transition-colors hover:bg-zinc-50/60 lg:grid lg:grid-cols-[minmax(0,1.4fr)_120px_minmax(0,1.6fr)_180px_230px] lg:items-center"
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
        />
      ) : null}
    </div>
  );
}
