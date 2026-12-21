import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { AlertCircle } from 'lucide-react';
import { BuilderStudio } from '@/components/studio/BuilderStudio';
import { getPageById, isStorageError } from '@/lib/storage';
import { PageIdSchema, type PageDocument } from '@/schemas/page';

export const metadata: Metadata = {
  title: 'Builder Studio | SchemaCraft',
  description: 'SchemaCraft interactive studio canvas with isolated iframe preview bridge.',
};

type StudioPageProps = {
  readonly params: Promise<{ pageId: string }>;
};

function StudioLoadingSkeleton() {
  return (
    <div
      data-workspace-mode="studio"
      className="flex min-h-0 flex-1 flex-col bg-zinc-100 p-4"
    >
      <div className="h-12 animate-pulse rounded-xl bg-white" />
      <div className="mt-4 flex-1 animate-pulse rounded-xl bg-white/80" />
    </div>
  );
}

async function StudioContent({ params }: StudioPageProps) {
  await connection();

  const { pageId } = await params;
  const parsedPageId = PageIdSchema.safeParse(pageId);
  if (!parsedPageId.success) {
    notFound();
  }

  let page: PageDocument | null = null;
  let loadErrorMessage: string | null = null;

  try {
    page = await getPageById(parsedPageId.data);
  } catch (error) {
    loadErrorMessage = isStorageError(error)
      ? `${error.code}: ${error.message}`
      : 'Unable to read page document from storage';
  }

  if (loadErrorMessage) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-6">
        <div className="max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-xs">
          <span className="mx-auto flex size-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
            <AlertCircle className="size-5" aria-hidden />
          </span>
          <h1 className="mt-4 text-base font-semibold text-zinc-900">Failed to load Studio</h1>
          <p className="mt-1.5 font-mono text-xs text-zinc-600">{loadErrorMessage}</p>
        </div>
      </div>
    );
  }

  if (!page) {
    notFound();
  }

  return <BuilderStudio initialPage={page} />;
}

export default function StudioPage({ params }: StudioPageProps) {
  return (
    <Suspense fallback={<StudioLoadingSkeleton />}>
      <StudioContent params={params} />
    </Suspense>
  );
}
