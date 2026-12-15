import type { RichTextProps } from '@/schemas/components/rich-text';
import { toSafeHref } from './shared';

type RichTextViewProps = {
  readonly props: RichTextProps;
};

export function RichTextView({ props }: RichTextViewProps) {
  const isLeftAligned = props.textAlign === 'left';
  const hasPrimaryCta = props.primaryCtaText.trim().length > 0;
  const hasSecondaryCta = props.secondaryCtaText.trim().length > 0;

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white px-5 py-7 shadow-xs md:px-10 md:py-10">
      <div
        className={`flex flex-col ${
          isLeftAligned ? 'items-start text-left' : 'mx-auto max-w-2xl items-center text-center'
        }`}
      >
        {props.eyebrow ? (
          <span className="inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-3 py-0.5 text-[11px] font-semibold tracking-wider text-zinc-700 uppercase">
            {props.eyebrow}
          </span>
        ) : null}

        <h2 className="mt-2.5 text-xl font-bold tracking-tight text-zinc-900 md:text-2xl">
          {props.title}
        </h2>

        {props.body ? (
          <p className="mt-2.5 text-sm leading-relaxed text-zinc-600">{props.body}</p>
        ) : null}

        {hasPrimaryCta || hasSecondaryCta ? (
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            {hasPrimaryCta ? (
              <a
                href={toSafeHref(props.primaryCtaHref)}
                className="inline-flex items-center justify-center rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 sm:text-sm"
              >
                {props.primaryCtaText}
              </a>
            ) : null}

            {hasSecondaryCta ? (
              <a
                href={toSafeHref(props.secondaryCtaHref)}
                className="inline-flex items-center justify-center rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 sm:text-sm"
              >
                {props.secondaryCtaText}
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
