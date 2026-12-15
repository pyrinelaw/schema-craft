'use client';

import type { CountdownTimerProps } from '@/schemas/components/countdown-timer';
import { useCountdown } from './shared';

type CountdownTimerViewProps = {
  readonly props: CountdownTimerProps;
};

export function CountdownTimerView({ props }: CountdownTimerViewProps) {
  const countdown = useCountdown(props.endsAt);

  const units = [
    { label: 'Days', value: countdown.days },
    { label: 'Hours', value: countdown.hours },
    { label: 'Mins', value: countdown.minutes },
    ...(props.showSeconds ? [{ label: 'Secs', value: countdown.seconds }] : []),
  ];

  return (
    <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 px-4 py-6 text-center md:py-8">
      <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">{props.title}</p>

      {countdown.isExpired ? (
        <p className="mt-3 inline-flex rounded-full bg-zinc-200/80 px-4 py-1.5 text-sm font-semibold text-zinc-700">
          {props.expiredText}
        </p>
      ) : (
        <div className="mt-3 flex items-center justify-center gap-2 sm:gap-3">
          {units.map((unit, index) => (
            <div key={unit.label} className="flex items-center gap-2 sm:gap-3">
              <div className="flex min-w-[3.25rem] flex-col items-center rounded-xl border border-zinc-200 bg-white px-2.5 py-2 shadow-2xs sm:min-w-[4rem]">
                <span className="font-mono text-xl font-bold tracking-tight text-zinc-950 tabular-nums sm:text-2xl">
                  {unit.value}
                </span>
                <span className="mt-0.5 text-[10px] font-medium text-zinc-500 uppercase">
                  {unit.label}
                </span>
              </div>
              {index < units.length - 1 ? (
                <span className="font-mono text-lg font-bold text-zinc-400" aria-hidden>
                  :
                </span>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {props.subtitle ? (
        <p className="mt-3 text-xs text-zinc-500">{props.subtitle}</p>
      ) : null}
    </section>
  );
}
