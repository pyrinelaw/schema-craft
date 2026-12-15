import Link from 'next/link';
import { Activity, ArrowUpRight } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';

export default function HomePage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-50 px-6">
      <section className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <BrandLogo />

        <p className="mt-6 text-sm leading-6 text-zinc-600">
          以 Zod 為單一真實來源的電商組件 Schema 工作台，所有頁面數據寫入前皆經過協議校驗並持久化至 Upstash Redis。
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            href="/preview/summer-flash-sale"
            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-800"
          >
            Preview Demo
            <ArrowUpRight className="size-4" aria-hidden />
          </Link>
          <a
            href="/api/health"
            className="inline-flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            <Activity className="size-4" aria-hidden />
            Check /api/health
          </a>
        </div>
      </section>
    </main>
  );
}
