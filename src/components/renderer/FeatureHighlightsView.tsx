import {
  Award,
  CreditCard,
  Headphones,
  RotateCcw,
  ShieldCheck,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import type {
  FeatureHighlightIcon,
  FeatureHighlightsProps,
} from '@/schemas/components/feature-highlights';

const FEATURE_ICON_MAP: Record<FeatureHighlightIcon, LucideIcon> = {
  truck: Truck,
  'rotate-ccw': RotateCcw,
  headphones: Headphones,
  'shield-check': ShieldCheck,
  'credit-card': CreditCard,
  award: Award,
};

type FeatureHighlightsViewProps = {
  readonly props: FeatureHighlightsProps;
};

export function FeatureHighlightsView({ props }: FeatureHighlightsViewProps) {
  if (props.items.length === 0) {
    return (
      <section className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-5 text-center text-xs text-zinc-500">
        暫無服務保障項目
      </section>
    );
  }

  return (
    <section
      aria-label="Store service highlights"
      className="grid grid-cols-2 gap-2.5 md:flex md:items-stretch md:gap-0 md:divide-x md:divide-zinc-200 md:rounded-xl md:border md:border-zinc-200 md:bg-zinc-50/60"
    >
      {props.items.map((item) => {
        const Icon = FEATURE_ICON_MAP[item.icon] ?? ShieldCheck;
        return (
          <div
            key={item.id}
            className="flex items-start gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 md:flex-1 md:items-center md:rounded-none md:border-0 md:bg-transparent md:px-4 md:py-3.5"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white text-zinc-700 ring-1 ring-zinc-200">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-900 sm:text-sm">{item.title}</p>
              {item.description ? (
                <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">{item.description}</p>
              ) : null}
            </div>
          </div>
        );
      })}
    </section>
  );
}
