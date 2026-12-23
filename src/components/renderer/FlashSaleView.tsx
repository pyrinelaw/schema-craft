'use client';

import { Zap } from 'lucide-react';
import type { FlashSaleProps } from '@/schemas/components/flash-sale';
import { formatCurrency, SafeImage, toSafeHref, useCountdown } from './shared';

type FlashSaleViewProps = {
  readonly props: FlashSaleProps;
};

export function FlashSaleView({ props }: FlashSaleViewProps) {
  const countdown = useCountdown(props.endsAt);
  const clampedPercent = Math.min(100, Math.max(0, Math.round(props.claimedPercent)));

  return (
    <section
      aria-label={props.title}
      className="overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-xs"
    >
      {/* Mobile compact urgency header */}
      <div className="flex items-center justify-between bg-rose-600 px-3.5 py-2 text-white md:hidden">
        <span className="inline-flex items-center gap-1 text-xs font-bold tracking-wide">
          <Zap className="size-3.5 fill-current" aria-hidden />
          {props.badgeText}
        </span>
        <span className="font-mono text-xs font-semibold tabular-nums">
          {countdown.isExpired
            ? '00:00:00'
            : `${countdown.hours}:${countdown.minutes}:${countdown.seconds}`}
        </span>
      </div>

      <div className="flex flex-col gap-4 p-3.5 md:flex-row md:items-center md:justify-between md:gap-5 md:p-4">
        {/* Left summary & progress */}
        <div className="flex flex-col gap-1.5 md:w-48 md:shrink-0">
          <div className="hidden items-center gap-1.5 md:flex">
            <span className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
              <Zap className="size-3 fill-current" aria-hidden />
              {props.badgeText}
            </span>
          </div>

          <div className="flex items-baseline justify-between gap-2 md:block">
            <h2 className="text-sm font-semibold text-zinc-900">{props.title}</h2>
            <p className="hidden font-mono text-lg font-bold tracking-tight text-zinc-950 tabular-nums md:mt-0.5 md:block">
              {countdown.isExpired
                ? '00:00:00'
                : `${countdown.hours}:${countdown.minutes}:${countdown.seconds}`}
            </p>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>已搶購 {clampedPercent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
              <div
                className="h-full rounded-full bg-rose-600 transition-all"
                style={{ width: `${clampedPercent}%` }}
              />
            </div>
          </div>
        </div>

        {/* Center featured products */}
        {props.products.length === 0 ? (
          <div className="flex-1 rounded-xl border border-dashed border-zinc-200 bg-zinc-50 px-3 py-4 text-center text-xs text-zinc-500">
            暫無閃購商品
          </div>
        ) : (
          <div
            className={`grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 ${
              props.products.length >= 4 ? '' : 'lg:grid-cols-3'
            }`.trim()}
          >
            {props.products.map((product) => (
              <div
                key={product.id}
                className="flex items-center gap-2.5 rounded-xl border border-zinc-100 bg-zinc-50/70 p-2"
              >
                <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-zinc-100">
                  <SafeImage src={product.imageUrl} alt={product.name} className="object-cover" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-zinc-900">{product.name}</p>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-sm font-bold text-rose-600">
                      {formatCurrency(product.price)}
                    </span>
                    {product.compareAtPrice !== null && product.compareAtPrice > product.price ? (
                      <span className="text-[11px] text-zinc-400 line-through">
                        {formatCurrency(product.compareAtPrice)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Right CTA */}
        <a
          href={toSafeHref(props.ctaHref)}
          className="inline-flex shrink-0 items-center justify-center rounded-full bg-zinc-900 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 md:py-2.5"
        >
          {props.ctaText}
        </a>
      </div>
    </section>
  );
}
