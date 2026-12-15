import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { AlertCircle } from 'lucide-react';
import { PageComponentsRenderer } from '@/components/renderer/ComponentRenderer';
import { getPageById, isStorageError } from '@/lib/storage';
import { PageIdSchema, SourceModeSchema, type PageDocument } from '@/schemas/page';

export const metadata: Metadata = {
  title: 'Storefront Preview | SchemaCraft',
  description: 'Isolated storefront preview canvas rendered from validated Zod page schemas.',
};

type PreviewPageProps = {
  readonly params: Promise<{ pageId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function PreviewLoadingSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-3 py-5 sm:px-6 sm:py-8">
      <div className="h-52 animate-pulse rounded-2xl bg-zinc-200/80 sm:h-72" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="h-40 animate-pulse rounded-xl bg-zinc-200/70" />
        <div className="h-40 animate-pulse rounded-xl bg-zinc-200/70" />
        <div className="hidden h-40 animate-pulse rounded-xl bg-zinc-200/70 md:block" />
        <div className="hidden h-40 animate-pulse rounded-xl bg-zinc-200/70 md:block" />
      </div>
    </div>
  );
}

async function PreviewContent({ params, searchParams }: PreviewPageProps) {
  await connection();

  const { pageId } = await params;
  const parsedPageId = PageIdSchema.safeParse(pageId);
  if (!parsedPageId.success) {
    notFound();
  }

  const resolvedSearchParams = await searchParams;
  const rawSource = Array.isArray(resolvedSearchParams.source)
    ? resolvedSearchParams.source[0]
    : resolvedSearchParams.source;
  const parsedSource = SourceModeSchema.safeParse(rawSource);
  const sourceMode = parsedSource.success ? parsedSource.data : 'draft';

  let page: PageDocument | null = null;
  let loadErrorMessage: string | null = null;

  try {
    page = await getPageById(parsedPageId.data);
  } catch (error) {
    loadErrorMessage = isStorageError(error)
      ? `${error.code}: ${error.message}`
      : '無法從儲存層讀取頁面資料';
  }

  if (loadErrorMessage) {
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center justify-center px-6 py-20 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
          <AlertCircle className="size-5" aria-hidden />
        </span>
        <h1 className="mt-4 text-base font-semibold text-zinc-900">預覽載入失敗</h1>
        <p className="mt-1.5 font-mono text-xs text-zinc-600">{loadErrorMessage}</p>
      </div>
    );
  }

  if (!page) {
    notFound();
  }

  const components =
    sourceMode === 'published' ? page.publishedComponents : page.draftComponents;

  return (
    <main
      data-preview-page-id={page.id}
      data-source-mode={sourceMode}
      className="mx-auto w-full max-w-5xl px-3 py-5 sm:px-6 sm:py-8"
    >
      <PageComponentsRenderer components={components} />
    </main>
  );
}

/**
 * 獨立預覽沙盒路由（/preview/[pageId]）：
 * 僅渲染純淨電商活動頁面內容，不包含任何工作台外框或控制面板，
 * 實現 CSS 與視口的物理隔離。
 */
export default function PreviewPage({ params, searchParams }: PreviewPageProps) {
  return (
    <div className="min-h-screen bg-white text-zinc-900">
      <Suspense fallback={<PreviewLoadingSkeleton />}>
        <PreviewContent params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
