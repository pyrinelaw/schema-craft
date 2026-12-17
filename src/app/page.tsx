import { connection } from 'next/server';
import { Suspense } from 'react';
import { AlertCircle } from 'lucide-react';
import { PageListClient } from '@/components/studio/PageListClient';
import { isStorageError, listPages, type ListPagesResult } from '@/lib/storage';

function PageListSkeleton() {
  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="h-14 border-b border-zinc-200 bg-white" />
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6">
        <div className="h-8 w-40 animate-pulse rounded-lg bg-zinc-200" />
        <div className="h-12 animate-pulse rounded-xl bg-white ring-1 ring-zinc-200" />
        <div className="h-64 animate-pulse rounded-2xl bg-white ring-1 ring-zinc-200" />
      </div>
    </div>
  );
}

async function PageListLoader() {
  await connection();

  let listResult: ListPagesResult | null = null;
  let errorMessage: string | null = null;

  try {
    listResult = await listPages();
  } catch (error) {
    errorMessage = isStorageError(error)
      ? `${error.code}: ${error.message}`
      : '無法讀取頁面列表，請確認 Upstash Redis 連線設定';
  }

  if (errorMessage || !listResult) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-6">
        <section className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-xs">
          <span className="mx-auto flex size-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
            <AlertCircle className="size-5" aria-hidden />
          </span>
          <h1 className="mt-4 text-base font-semibold text-zinc-900">Page List 載入失敗</h1>
          <p className="mt-1.5 font-mono text-xs text-zinc-600">
            {errorMessage ?? '未知錯誤'}
          </p>
          <a
            href="/api/health"
            className="mt-4 inline-flex rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            Check /api/health
          </a>
        </section>
      </main>
    );
  }

  return (
    <PageListClient
      initialPages={listResult.pages}
      skippedPageIds={listResult.skippedPageIds}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<PageListSkeleton />}>
      <PageListLoader />
    </Suspense>
  );
}
