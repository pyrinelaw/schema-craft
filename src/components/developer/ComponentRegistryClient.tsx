'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  Eye,
  FileJson,
  Lock,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { ComponentRenderer } from '@/components/renderer/ComponentRenderer';
import type { InspectedComponentSpec } from '@/lib/registry-inspector';
import type { ComponentType } from '@/schemas/page';
import {
  COMPONENT_CATEGORY_LABELS,
  type ComponentCategory,
} from '@/schemas/registry';

type InspectorTab = 'zod_type' | 'defaults_schema' | 'live_preview';
type CategoryFilter = 'all' | ComponentCategory;

export type ComponentRegistryClientProps = {
  readonly components: readonly InspectedComponentSpec[];
};

function buildDefaultComponentInstance(spec: InspectedComponentSpec): unknown {
  return {
    id: `registry_${spec.type.toLowerCase()}`,
    type: spec.type,
    props: spec.defaultProps,
  };
}

export function ComponentRegistryClient({
  components,
}: ComponentRegistryClientProps) {
  const [selectedType, setSelectedType] = useState<ComponentType>(
    components[0]?.type ?? 'Banner',
  );
  const [activeTab, setActiveTab] = useState<InspectorTab>('zod_type');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [previewNarrow, setPreviewNarrow] = useState<boolean>(false);

  const filteredComponents = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return components.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (!query) return true;
      return (
        item.type.toLowerCase().includes(query) ||
        item.displayName.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        item.categoryLabel.toLowerCase().includes(query)
      );
    });
  }, [components, categoryFilter, searchQuery]);

  const selectedSpec = useMemo(
    () =>
      components.find((item) => item.type === selectedType) ??
      components[0],
    [components, selectedType],
  );

  const availableCategories = useMemo(() => {
    const seen = new Set<ComponentCategory>();
    for (const item of components) {
      seen.add(item.category);
    }
    return Array.from(seen);
  }, [components]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      // Clipboard API 不可用時安靜忽略
    }
  };

  const selectedComponentSample = useMemo(
    () => (selectedSpec ? buildDefaultComponentInstance(selectedSpec) : null),
    [selectedSpec],
  );

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 text-zinc-900">
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {/* 頁首區 */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
                Component Registry
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                <Lock className="size-3" aria-hidden />
                Code-as-Schema Read-Only
              </span>
            </div>
            <p className="mt-1 text-sm text-zinc-500">
              Inspect all {components.length} registered storefront components, Zod contracts,{' '}
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-700">
                z.infer
              </code>{' '}
              types, and factory{' '}
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-700">
                defaultProps
              </code>
              .
            </p>
          </div>

          <Link
            href={
              selectedSpec
                ? `/playground?component=${encodeURIComponent(selectedSpec.type)}`
                : '/playground'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-600"
          >
            Test in Schema Playground
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </div>

        {/* 搜尋與分類篩選條 */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-zinc-900 text-white'
                  : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
              }`}
            >
              All ({components.length})
            </button>
            {availableCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  categoryFilter === cat
                    ? 'bg-zinc-900 text-white'
                    : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                {COMPONENT_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-zinc-400"
              aria-hidden
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search component or prop..."
              aria-label="Search component registry"
              className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pr-3 pl-8 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* 左網格 + 右側唯讀檢視工作台 */}
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* 左側：組件卡片網格 */}
          <section aria-label="Registered components grid" className="min-w-0 lg:col-span-6 xl:col-span-7">
            {filteredComponents.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">
                No registered components match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {filteredComponents.map((spec) => {
                  const isSelected = selectedSpec?.type === spec.type;
                  const sample = buildDefaultComponentInstance(spec);

                  return (
                    <div
                      key={spec.type}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedType(spec.type)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedType(spec.type);
                        }
                      }}
                      aria-pressed={isSelected}
                      className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-white text-left transition-all focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                        isSelected
                          ? 'border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm'
                          : 'border-zinc-200 hover:border-zinc-300 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-900">
                              {spec.displayName}
                            </span>
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                              {spec.fields.length} props
                            </span>
                          </div>
                          <span className="mt-0.5 block text-[11px] font-medium text-indigo-600">
                            {spec.categoryLabel}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-zinc-100 text-zinc-500 group-hover:bg-zinc-200'
                          }`}
                        >
                          {isSelected ? 'Inspecting' : 'Select'}
                        </span>
                      </div>

                      {/* 縮略實時組件預覽 */}
                      <div
                        aria-hidden
                        inert
                        className="relative h-40 w-full overflow-hidden border-b border-zinc-100 bg-zinc-50 p-3"
                      >
                        <div className="pointer-events-none origin-top-left scale-[0.58] w-[172%]">
                          <ComponentRenderer component={sample} />
                        </div>
                      </div>

                      <p className="line-clamp-2 px-4 py-3 text-xs leading-relaxed text-zinc-500">
                        {spec.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 右側：唯讀 Zod / z.infer / defaultProps 檢視面板 */}
          {selectedSpec ? (
            <aside
              aria-label="Selected component schema inspector"
              className="min-w-0 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs lg:sticky lg:top-6 lg:col-span-6 lg:flex lg:max-h-[calc(100vh-3rem)] lg:flex-col xl:col-span-5"
            >
              <div className="shrink-0 border-b border-zinc-200 bg-zinc-950 px-4 py-3.5 text-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="size-4 text-indigo-400" aria-hidden />
                    <h2 className="text-sm font-semibold">{selectedSpec.displayName}</h2>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                      type=&quot;{selectedSpec.type}&quot;
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-400/30">
                    <ShieldCheck className="size-3" aria-hidden />
                    Single Source of Truth
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                  {selectedSpec.description}
                </p>

                {/* Inspector Tabs */}
                <div className="mt-3 flex flex-wrap gap-1.5" role="tablist">
                  {(
                    [
                      { id: 'zod_type', label: 'Zod & z.infer', Icon: Code2 },
                      { id: 'defaults_schema', label: 'defaultProps & JSON Schema', Icon: FileJson },
                      { id: 'live_preview', label: 'Live Preview', Icon: Eye },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const isActive = activeTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActiveTab(id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                          isActive
                            ? 'bg-white text-zinc-950'
                            : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        <Icon className="size-3.5" aria-hidden />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
                {activeTab === 'zod_type' ? (
                  <>
                    {/* 欄位約束表格 */}
                    <div>
                      <h3 className="mb-2 text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                        Props Constraints ({selectedSpec.fields.length})
                      </h3>
                      <div className="overflow-x-auto rounded-xl border border-zinc-200">
                        <table className="w-full border-collapse text-left text-[11px]">
                          <thead className="bg-zinc-50 text-zinc-500">
                            <tr className="border-b border-zinc-200">
                              <th className="px-3 py-2 font-medium">Field</th>
                              <th className="px-3 py-2 font-medium">Rules</th>
                              <th className="px-3 py-2 font-medium">Default</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {selectedSpec.fields.map((field) => (
                              <tr key={field.name} className="align-top">
                                <td className="px-3 py-2">
                                  <code className="font-mono font-semibold text-zinc-900">
                                    {field.name}
                                  </code>
                                  <div className="mt-0.5 max-w-[150px] truncate font-mono text-[10px] text-zinc-500" title={field.tsType}>
                                    {field.tsType}
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  {field.constraints.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {field.constraints.map((rule) => (
                                        <span
                                          key={rule}
                                          className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700"
                                        >
                                          {rule}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-zinc-400">string</span>
                                  )}
                                  {field.description ? (
                                    <p className="mt-1 text-[10px] leading-snug text-zinc-500">
                                      {field.description}
                                    </p>
                                  ) : null}
                                </td>
                                <td className="max-w-[110px] truncate px-3 py-2 font-mono text-[10px] text-zinc-600" title={field.defaultValue}>
                                  {field.defaultValue}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* z.infer TypeScript 型別（唯讀） */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                          z.infer TypeScript Type (Read-Only)
                        </h3>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText('infer', selectedSpec.inferredTypeCode)
                          }
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-50"
                        >
                          {copiedKey === 'infer' ? (
                            <>
                              <Check className="size-3 text-emerald-600" aria-hidden />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" aria-hidden />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-xl bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed text-emerald-300">
                        <code>{selectedSpec.inferredTypeCode}</code>
                      </pre>
                    </div>

                    {/* Zod Schema 規則定義（唯讀） */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                          Zod Definition (Read-Only)
                        </h3>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText('zod', selectedSpec.zodDefinitionCode)
                          }
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-50"
                        >
                          {copiedKey === 'zod' ? (
                            <>
                              <Check className="size-3 text-emerald-600" aria-hidden />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" aria-hidden />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-xl bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed text-indigo-200">
                        <code>{selectedSpec.zodDefinitionCode}</code>
                      </pre>
                    </div>
                  </>
                ) : activeTab === 'defaults_schema' ? (
                  <>
                    {/* 出廠 defaultProps */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                          Factory defaultProps
                        </h3>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              'defaults',
                              JSON.stringify(selectedSpec.defaultProps, null, 2),
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-50"
                        >
                          {copiedKey === 'defaults' ? (
                            <>
                              <Check className="size-3 text-emerald-600" aria-hidden />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" aria-hidden />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-xl bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed text-zinc-100">
                        <code>{JSON.stringify(selectedSpec.defaultProps, null, 2)}</code>
                      </pre>
                    </div>

                    {/* z.toJSONSchema() 導出格式（同步供給 MCP & AI Prompt） */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                          Serialized JSON Schema (z.toJSONSchema)
                        </h3>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              'jsonSchema',
                              JSON.stringify(selectedSpec.propsJsonSchema, null, 2),
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-zinc-200 px-2 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-50"
                        >
                          {copiedKey === 'jsonSchema' ? (
                            <>
                              <Check className="size-3 text-emerald-600" aria-hidden />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" aria-hidden />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-xl bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed text-sky-200">
                        <code>{JSON.stringify(selectedSpec.propsJsonSchema, null, 2)}</code>
                      </pre>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-600">
                        Rendered via <code className="font-mono">ComponentRenderer</code>
                      </span>
                      <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setPreviewNarrow(false)}
                          className={`rounded-md px-2 py-0.5 font-medium ${
                            !previewNarrow ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-500'
                          }`}
                        >
                          Desktop
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewNarrow(true)}
                          className={`rounded-md px-2 py-0.5 font-medium ${
                            previewNarrow ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-500'
                          }`}
                        >
                          375px
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-zinc-100 p-3">
                      <div
                        className={`mx-auto rounded-xl bg-white p-3 shadow-2xs transition-all ${
                          previewNarrow ? 'w-[375px]' : 'w-full'
                        }`}
                      >
                        {selectedComponentSample ? (
                          <ComponentRenderer component={selectedComponentSample} />
                        ) : null}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          ) : null}
        </div>
      </main>
    </div>
  );
}
