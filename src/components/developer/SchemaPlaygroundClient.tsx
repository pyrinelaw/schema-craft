'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ComponentDegradedCard } from '@/components/renderer/ComponentErrorBoundary';
import { ComponentRenderer } from '@/components/renderer/ComponentRenderer';
import { handleCodeEditorTabKeyDown } from '@/lib/code-editor';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import { DEFAULT_ENDS_AT } from '@/schemas/components/shared';
import { ComponentSchema, type ComponentType } from '@/schemas/page';
import {
  COMPONENT_REGISTRY,
  REGISTERED_COMPONENT_TYPES,
} from '@/schemas/registry';

type PlaygroundPresetKind = 'valid' | 'dirty' | 'unknown';

export type SchemaPlaygroundClientProps = {
  readonly initialComponentType?: ComponentType;
};

const TOP_NEIGHBOR_COMPONENT = {
  id: 'playground_neighbor_top',
  type: 'Banner' as const,
  props: {
    title: 'Healthy Neighbor: Summer Showcase',
    subtitle:
      'Neighbor blocks share the page container and remain 100% functional if the center slot fails.',
    imageUrl:
      'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80',
    ctaText: 'Browse Deals',
    ctaHref: '#showcase',
    textAlign: 'center' as const,
    endsAt: null,
  },
};

const BOTTOM_NEIGHBOR_COMPONENT = {
  id: 'playground_neighbor_bottom',
  type: 'FeatureHighlights' as const,
  props: {
    items: [
      {
        id: 'pg_fh_1',
        icon: 'shield-check' as const,
        title: 'Zod Deterministic Guardrail',
        description: 'safeParse() blocks malformed props pre-render',
      },
      {
        id: 'pg_fh_2',
        icon: 'truck' as const,
        title: 'Component ErrorBoundary',
        description: 'Faulty block degrades without crashing siblings',
      },
      {
        id: 'pg_fh_3',
        icon: 'award' as const,
        title: 'Zero White-Screen',
        description: 'Isolated diagnostic card rendered in-place',
      },
    ],
  },
};

function buildValidPresetPayload(type: ComponentType): Record<string, unknown> {
  const entry = COMPONENT_REGISTRY[type];
  return {
    id: `pg_${type.toLowerCase()}_valid`,
    type,
    props: structuredClone(entry.defaultProps),
  };
}

function buildDirtyPresetPayload(type: ComponentType): Record<string, unknown> {
  const id = `pg_${type.toLowerCase()}_dirty`;

  switch (type) {
    case 'Banner':
      return {
        id,
        type,
        props: {
          title: '',
          subtitle: '標題不得為空，連結含危險 javascript: 協議，且結束日期非 ISO UTC',
          imageUrl: 'javascript:alert(1)',
          ctaText: '',
          ctaHref: '//evil-redirect.example/phish',
          textAlign: 'justify',
          endsAt: '明天晚上九點',
        },
      };
    case 'ProductGrid':
      return {
        id,
        type,
        props: {
          title: '髒數據商品測試網格',
          columns: 5,
          ctaText: '',
          items: [
            {
              id: 'bad item id!',
              name: '',
              price: '99 元',
              compareAtPrice: -10,
              imageUrl: 'not-a-valid-url',
              rating: 7.5,
              reviewCount: 3.5,
            },
          ],
        },
      };
    case 'CouponList':
      return {
        id,
        type,
        props: {
          title: '',
          ctaText: '立即領取這張超級無敵長到爆掉按鈕限制的優惠券文案',
          coupons: [
            {
              id: 'dup_coupon',
              code: 'bad code!',
              discountText: '',
              conditionText: '滿 100 可用',
            },
            {
              id: 'dup_coupon',
              code: 'x',
              discountText: '折 20',
              conditionText: '',
            },
          ],
        },
      };
    case 'FlashSale':
      return {
        id,
        type,
        props: {
          title: '',
          badgeText: 'FLASH',
          endsAt: 'next-friday',
          claimedPercent: 145,
          ctaText: '搶購',
          ctaHref: 'javascript:void(0)',
          products: [
            {
              id: 'fs_bad',
              name: '折扣價大於原價測試商品',
              price: 199,
              compareAtPrice: 99,
              imageUrl: 'ftp://invalid.example/shoe.png',
            },
          ],
        },
      };
    case 'RichText':
      return {
        id,
        type,
        props: {
          eyebrow: 'EDITORIAL',
          title: '',
          body: '',
          textAlign: 'right',
          primaryCtaText: '了解詳情',
          primaryCtaHref: 'javascript:alert(document.cookie)',
          secondaryCtaText: '',
          secondaryCtaHref: '//protocol-relative.example',
        },
      };
    case 'CountdownTimer':
      return {
        id,
        type,
        props: {
          title: '',
          subtitle: '非法日期與錯誤布林型別注入',
          endsAt: '2026-13-45',
          expiredText: '',
          showSeconds: 'yes',
        },
      };
    case 'CategoryNav':
      return {
        id,
        type,
        props: {
          title: '異常分類導覽',
          categories: [
            {
              id: 'bad id with space',
              label: '',
              href: 'javascript:alert(1)',
              icon: 'non-existent-icon',
              imageUrl: '/not-http-url.png',
            },
          ],
        },
      };
    case 'FeatureHighlights':
      return {
        id,
        type,
        props: {
          items: [
            {
              id: 'fh_dup',
              icon: 'spaceship',
              title: '',
              description: '',
            },
            {
              id: 'fh_dup',
              icon: 'truck',
              title: '重複 ID 的服務卡片',
              description: '驗證 superRefine 唯一鍵檢查',
            },
          ],
        },
      };
    default: {
      const exhaustive: never = type;
      return {
        id,
        type: exhaustive,
        props: {},
      };
    }
  }
}

function buildUnknownComponentPayload(): Record<string, unknown> {
  return {
    id: 'pg_unregistered_01',
    type: 'CustomVideoCarousel',
    props: {
      autoplay: true,
      videos: ['https://example.com/demo.mp4'],
    },
  };
}

function resolveDefaultEndsAtHint(type: ComponentType): string {
  return type === 'FlashSale' || type === 'CountdownTimer'
    ? `Valid date example: ${DEFAULT_ENDS_AT}`
    : 'Powered by ComponentSchema.safeParse() + ComponentErrorBoundary';
}

export function SchemaPlaygroundClient({
  initialComponentType = 'ProductGrid',
}: SchemaPlaygroundClientProps) {
  const [selectedType, setSelectedType] =
    useState<ComponentType>(initialComponentType);
  const [activePreset, setActivePreset] = useState<PlaygroundPresetKind>('valid');
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(buildValidPresetPayload(initialComponentType), null, 2),
  );
  const [showNeighbors, setShowNeighbors] = useState<boolean>(true);

  const handleSelectComponentType = (nextType: ComponentType) => {
    setSelectedType(nextType);
    const nextPayload =
      activePreset === 'dirty'
        ? buildDirtyPresetPayload(nextType)
        : buildValidPresetPayload(nextType);
    if (activePreset === 'unknown') {
      setActivePreset('valid');
    }
    setPayloadText(JSON.stringify(nextPayload, null, 2));
  };

  const handleSwitchPreset = (kind: PlaygroundPresetKind) => {
    setActivePreset(kind);
    const nextPayload =
      kind === 'valid'
        ? buildValidPresetPayload(selectedType)
        : kind === 'dirty'
          ? buildDirtyPresetPayload(selectedType)
          : buildUnknownComponentPayload();
    setPayloadText(JSON.stringify(nextPayload, null, 2));
  };

  const inspection = useMemo<{
    readonly jsonSyntaxError: string | null;
    readonly parsedJson: unknown;
    readonly schemaPassed: boolean;
    readonly issues: readonly ValidationIssue[];
  }>(() => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch (error) {
      return {
        jsonSyntaxError:
          error instanceof Error ? error.message : 'Invalid JSON syntax',
        parsedJson: null,
        schemaPassed: false,
        issues: [],
      };
    }

    const result = ComponentSchema.safeParse(parsed);
    if (result.success) {
      return {
        jsonSyntaxError: null,
        parsedJson: parsed,
        schemaPassed: true,
        issues: [],
      };
    }

    return {
      jsonSyntaxError: null,
      parsedJson: parsed,
      schemaPassed: false,
      issues: formatZodIssues(result.error),
    };
  }, [payloadText]);

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 text-zinc-900">
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {/* 頁首區與一鍵切換控制列 */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
                Schema Playground
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
                <FlaskConical className="size-3" aria-hidden />
                Guardrail &amp; Isolation Sandbox
              </span>
            </div>
            <p className="mt-1 text-sm text-zinc-500">
              Toggle between valid and dirty payloads to inspect deterministic{' '}
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-700">
                ZodError
              </code>{' '}
              diagnostics and zero-white-screen{' '}
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-700">
                ComponentRenderer
              </code>{' '}
              degradation.
            </p>
          </div>

          {/* 一鍵切換合法／髒數據／未註冊組件 */}
          <div
            role="group"
            aria-label="Payload preset switcher"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              onClick={() => handleSwitchPreset('valid')}
              aria-pressed={activePreset === 'valid'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                activePreset === 'valid'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'border border-zinc-200 bg-white text-zinc-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <ShieldCheck className="size-3.5" aria-hidden />
              Valid Payload
            </button>
            <button
              type="button"
              onClick={() => handleSwitchPreset('dirty')}
              aria-pressed={activePreset === 'dirty'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                activePreset === 'dirty'
                  ? 'bg-rose-600 text-white shadow-2xs'
                  : 'border border-zinc-200 bg-white text-zinc-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800'
              }`}
            >
              <ShieldAlert className="size-3.5" aria-hidden />
              Dirty Payload
            </button>
            <button
              type="button"
              onClick={() => handleSwitchPreset('unknown')}
              aria-pressed={activePreset === 'unknown'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                activePreset === 'unknown'
                  ? 'bg-amber-600 text-white shadow-2xs'
                  : 'border border-zinc-200 bg-white text-zinc-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900'
              }`}
            >
              <AlertTriangle className="size-3.5" aria-hidden />
              Unregistered Component
            </button>
          </div>
        </div>

        {/* 8 個已註冊組件快速選擇器 */}
        <div
          className="mt-5 flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Target component selector"
        >
          {REGISTERED_COMPONENT_TYPES.map((type) => {
            const isSelected = selectedType === type && activePreset !== 'unknown';
            return (
              <button
                key={type}
                type="button"
                onClick={() => handleSelectComponentType(type)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  isSelected
                    ? 'bg-zinc-900 text-white'
                    : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>

        {/* 雙欄工作區：左 JSON + ZodError 診斷；右隔離渲染預覽 */}
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* 左欄：Payload JSON 編輯器與 ZodError 路徑列表 */}
          <section
            aria-label="Payload input and Zod diagnostics"
            className="min-w-0 space-y-4 lg:col-span-5"
          >
            <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-950 text-zinc-100 shadow-xs">
              <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
                <span className="font-mono text-xs font-medium text-zinc-300">
                  component-payload.json
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    inspection.jsonSyntaxError
                      ? 'bg-amber-500/15 text-amber-300'
                      : inspection.schemaPassed
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {inspection.jsonSyntaxError
                    ? 'JSON Syntax Error'
                    : inspection.schemaPassed
                      ? 'Zod PASSED'
                      : `Zod BLOCKED (${inspection.issues.length})`}
                </span>
              </div>

              <textarea
                aria-label="Component payload JSON editor"
                value={payloadText}
                onChange={(event) => setPayloadText(event.target.value)}
                onKeyDown={(event) =>
                  handleCodeEditorTabKeyDown(event, setPayloadText)
                }
                spellCheck={false}
                rows={18}
                className="w-full resize-y bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100 focus:outline-none"
              />

              <div className="border-t border-zinc-800 px-4 py-2 text-[11px] text-zinc-400">
                {resolveDefaultEndsAtHint(selectedType)}
              </div>
            </div>

            {/* ZodError 精準路徑診斷面板 */}
            <div
              role="status"
              aria-label="Zod validation diagnostics"
              className={`rounded-2xl border p-4 ${
                inspection.jsonSyntaxError
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : inspection.schemaPassed
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-rose-200 bg-rose-50 text-rose-950'
              }`}
            >
              {inspection.jsonSyntaxError ? (
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
                  <div>
                    <h2 className="text-xs font-semibold">JSON Parse Failed</h2>
                    <p className="mt-1 font-mono text-[11px]">{inspection.jsonSyntaxError}</p>
                  </div>
                </div>
              ) : inspection.schemaPassed ? (
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                  <div>
                    <h2 className="text-xs font-semibold">
                      ComponentSchema.safeParse() PASSED (0 errors)
                    </h2>
                    <p className="mt-0.5 text-xs text-emerald-800">
                      Payload satisfies the Zod schema contract and renders normally in the preview pane.
                    </p>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="size-4 shrink-0 text-rose-600" aria-hidden />
                      <h2 className="text-xs font-semibold">
                        ZodError Path Diagnostics ({inspection.issues.length}{' '}
                        {inspection.issues.length === 1 ? 'issue' : 'issues'} blocked)
                      </h2>
                    </div>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {inspection.issues.map((issue, index) => (
                      <li
                        key={`${issue.path}-${index}`}
                        className="rounded-lg border border-rose-200/80 bg-white px-3 py-2 text-xs shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800">
                            {issue.path}
                          </code>
                          {issue.code ? (
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                              {issue.code}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-zinc-700">
                          {issue.message}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {/* 右欄：復用 ComponentRenderer 展示錯誤邊界與局部降級隔離 */}
          <section
            aria-label="Live ComponentRenderer isolation preview"
            className="min-w-0 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xs lg:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <Layers className="size-4 text-indigo-600" aria-hidden />
                <h2 className="text-xs font-semibold text-zinc-900">
                  ComponentRenderer Isolation Preview
                </h2>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-600">
                <input
                  type="checkbox"
                  checked={showNeighbors}
                  onChange={(event) => setShowNeighbors(event.target.checked)}
                  className="size-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Show healthy neighbor blocks (verify zero white-screen)</span>
              </label>
            </div>

            <div className="space-y-4 bg-zinc-100/70 p-4 sm:p-5">
              {showNeighbors ? (
                <div className="rounded-xl bg-white p-2 shadow-2xs ring-1 ring-zinc-200/80">
                  <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-medium text-emerald-700">
                    <Sparkles className="size-3" aria-hidden />
                    Neighbor #1 (Healthy Banner)
                  </div>
                  <ComponentRenderer component={TOP_NEIGHBOR_COMPONENT} />
                </div>
              ) : null}

              {/* 核心受測渲染插槽 */}
              <div
                className={`rounded-xl bg-white p-2.5 shadow-2xs ring-2 ${
                  inspection.schemaPassed
                    ? 'ring-emerald-400/70'
                    : 'ring-rose-400/70'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[10px] font-semibold">
                  <span className="text-zinc-600">
                    Target Slot · Rendered via ComponentRenderer
                  </span>
                  <span
                    className={
                      inspection.schemaPassed ? 'text-emerald-700' : 'text-rose-700'
                    }
                  >
                    {inspection.jsonSyntaxError
                      ? 'Syntax Blocked'
                      : inspection.schemaPassed
                        ? 'Normal Render'
                        : 'Degraded In-Place'}
                  </span>
                </div>

                {inspection.jsonSyntaxError ? (
                  <ComponentDegradedCard
                    componentId="playground_target"
                    componentType={selectedType}
                    title="JSON Syntax Error (Blocked Before Render)"
                    details={[inspection.jsonSyntaxError]}
                  />
                ) : (
                  <ComponentRenderer component={inspection.parsedJson} />
                )}
              </div>

              {showNeighbors ? (
                <div className="rounded-xl bg-white p-2 shadow-2xs ring-1 ring-zinc-200/80">
                  <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-medium text-emerald-700">
                    <Sparkles className="size-3" aria-hidden />
                    Neighbor #2 (Healthy FeatureHighlights)
                  </div>
                  <ComponentRenderer component={BOTTOM_NEIGHBOR_COMPONENT} />
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
