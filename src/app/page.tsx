import { Activity, Boxes } from 'lucide-react';

export default function HomePage() {
  return (
    <main className="flex flex-1 items-center justify-center bg-zinc-50 px-6">
      <section className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-zinc-900 text-white">
            <Boxes className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-zinc-900">SchemaCraft</h1>
            <p className="text-sm text-zinc-500">AI-driven e-commerce component schema studio</p>
          </div>
        </div>

        <p className="mt-6 text-sm leading-6 text-zinc-600">
          以 Zod 為單一真實來源的電商組件 Schema 工作台，所有頁面數據寫入前皆經過協議校驗並持久化至 Upstash Redis。
        </p>

        <a
          href="/api/health"
          className="mt-6 inline-flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
        >
          <Activity className="size-4" aria-hidden />
          Check /api/health
        </a>
      </section>
    </main>
  );
}
