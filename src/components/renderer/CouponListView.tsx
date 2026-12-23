'use client';

import { useState } from 'react';
import { Check, Scissors, Ticket } from 'lucide-react';
import type { CouponListProps } from '@/schemas/components/coupon-list';

type CouponListViewProps = {
  readonly props: CouponListProps;
};

export function CouponListView({ props }: CouponListViewProps) {
  const [claimedIds, setClaimedIds] = useState<ReadonlySet<string>>(() => new Set());

  const handleClaimCoupon = (couponId: string, code: string) => {
    setClaimedIds((prev) => new Set(prev).add(couponId));
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => undefined);
    }
  };

  return (
    <section className="space-y-3">
      {props.title ? (
        <h2 className="text-base font-semibold tracking-tight text-zinc-900 md:text-lg">
          {props.title}
        </h2>
      ) : null}

      {props.coupons.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-7 text-center text-zinc-500">
          <Ticket className="size-6 opacity-50" aria-hidden />
          <p className="mt-2 text-xs">暫無優惠券資料</p>
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 gap-2.5 md:gap-3 ${
            props.coupons.length === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'
          }`}
        >
          {props.coupons.map((coupon) => {
            const isClaimed = claimedIds.has(coupon.id);
            return (
              <article
                key={coupon.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-3.5 md:flex-col md:items-stretch md:justify-between md:p-4"
              >
                <div className="min-w-0 md:text-center">
                  <p className="text-base font-bold tracking-tight text-zinc-950 md:text-lg">
                    {coupon.discountText}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500">{coupon.conditionText}</p>
                  <p className="mt-1.5 inline-block rounded bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-700 ring-1 ring-zinc-200">
                    {coupon.code}
                  </p>
                </div>

                <div className="hidden items-center gap-2 py-1 text-zinc-300 md:flex" aria-hidden>
                  <span className="h-px flex-1 border-t border-dashed border-zinc-300" />
                  <Scissors className="size-3.5 shrink-0 text-zinc-400" />
                  <span className="h-px flex-1 border-t border-dashed border-zinc-300" />
                </div>

                <button
                  type="button"
                  onClick={() => handleClaimCoupon(coupon.id, coupon.code)}
                  className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors md:w-full ${
                    isClaimed
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-zinc-900 text-white hover:bg-zinc-800'
                  }`}
                >
                  {isClaimed ? <Check className="size-3.5" aria-hidden /> : null}
                  {isClaimed ? '已領取並複製' : props.ctaText}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
