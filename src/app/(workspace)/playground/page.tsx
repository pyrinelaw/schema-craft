import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SchemaPlaygroundClient } from '@/components/developer/SchemaPlaygroundClient';
import type { ComponentType } from '@/schemas/page';
import { REGISTERED_COMPONENT_TYPES } from '@/schemas/registry';

export const metadata: Metadata = {
  title: 'Schema Playground | SchemaCraft',
  description:
    'Interactive Zod validation & ErrorBoundary isolation playground reusing ComponentRenderer across valid and malformed component payloads.',
};

type SchemaPlaygroundPageProps = {
  readonly searchParams: Promise<{ readonly component?: string }>;
};

function resolveInitialComponentType(raw?: string): ComponentType {
  if (!raw) return 'ProductGrid';
  const match = REGISTERED_COMPONENT_TYPES.find((item) => item === raw);
  return match ?? 'ProductGrid';
}

function PlaygroundSkeleton() {
  return (
    <div className="flex-1 bg-zinc-50">
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6">
        <div className="h-8 w-52 animate-pulse rounded-lg bg-zinc-200" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-96 animate-pulse rounded-2xl bg-white ring-1 ring-zinc-200 lg:col-span-5" />
          <div className="h-96 animate-pulse rounded-2xl bg-white ring-1 ring-zinc-200 lg:col-span-7" />
        </div>
      </div>
    </div>
  );
}

async function PlaygroundLoader({ searchParams }: SchemaPlaygroundPageProps) {
  const params = await searchParams;
  const initialComponentType = resolveInitialComponentType(params.component);
  return <SchemaPlaygroundClient initialComponentType={initialComponentType} />;
}

export default function SchemaPlaygroundPage({
  searchParams,
}: SchemaPlaygroundPageProps) {
  return (
    <Suspense fallback={<PlaygroundSkeleton />}>
      <PlaygroundLoader searchParams={searchParams} />
    </Suspense>
  );
}
