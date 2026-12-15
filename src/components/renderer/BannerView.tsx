'use client';

import { Clock } from 'lucide-react';
import type { BannerProps } from '@/schemas/components/banner';
import { SafeImage, toSafeHref, useCountdown } from './shared';

type BannerViewProps = {
  readonly props: BannerProps;
};

export function BannerView({ props }: BannerViewProps) {
  const countdown = useCountdown(props.endsAt);
  const isLeftAligned = props.textAlign === 'left';

  return (
    <section
      aria-label={props.title}
      className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-900 text-white shadow-xs"
    >
      <div className="relative min-h-[210px] w-full sm:min-h-[260px] md:min-h-[300px]">
        <SafeImage
          src={props.imageUrl}
          alt={props.title}
          priority
          className="object-cover"
          fallbackClassName="bg-zinc-800 text-zinc-400"
        />
        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-t from-zinc-950/75 via-zinc-950/40 to-zinc-950/25"
        />

        <div
          className={`relative z-10 flex min-h-[210px] flex-col justify-center px-5 py-8 sm:min-h-[260px] sm:px-10 md:min-h-[300px] ${
            isLeftAligned ? 'items-start text-left' : 'items-center text-center'
          }`}
        >
          <h2 className="max-w-2xl text-2xl font-bold tracking-tight text-white drop-shadow-xs sm:text-3xl md:text-4xl">
            {props.title}
          </h2>

          {props.subtitle ? (
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-zinc-100/95 sm:text-sm md:text-base">
              {props.subtitle}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <a
              href={toSafeHref(props.ctaHref)}
              className="inline-flex items-center justify-center rounded-full bg-white px-5 py-2 text-xs font-semibold text-zinc-950 shadow-xs transition-colors hover:bg-zinc-100 sm:px-6 sm:py-2.5 sm:text-sm"
            >
              {props.ctaText}
            </a>
          </div>
        </div>

        {props.endsAt ? (
          <div className="absolute right-3 bottom-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-zinc-950/75 px-3 py-1 font-mono text-[11px] font-medium text-white backdrop-blur-xs sm:right-5 sm:bottom-5">
            <Clock className="size-3.5 text-amber-300" aria-hidden />
            {countdown.isExpired ? (
              <span>已結束</span>
            ) : (
              <span>
                {countdown.days}d {countdown.hours}h {countdown.minutes}m {countdown.seconds}s
              </span>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
