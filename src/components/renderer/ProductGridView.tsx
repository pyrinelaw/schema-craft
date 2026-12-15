'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ShoppingBag, Star } from 'lucide-react';
import type { ProductGridColumns, ProductGridProps } from '@/schemas/components/product-grid';
import { formatCurrency, SafeImage } from './shared';

const DESKTOP_GRID_COLUMNS: Record<ProductGridColumns, string> = {
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-4',
};

type ProductGridViewProps = {
  readonly props: ProductGridProps;
};

export function ProductGridView({ props }: ProductGridViewProps) {
  const [addedItemIds, setAddedItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const activeTimers = timersRef.current;
    return () => {
      activeTimers.forEach((timer) => clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const handleAddToCart = (itemId: string) => {
    setAddedItemIds((prev) => new Set(prev).add(itemId));
    const existingTimer = timersRef.current.get(itemId);
    if (existingTimer) clearTimeout(existingTimer);

    const nextTimer = setTimeout(() => {
      setAddedItemIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
      timersRef.current.delete(itemId);
    }, 1500);
    timersRef.current.set(itemId, nextTimer);
  };

  return (
    <section className="space-y-3">
      {props.title ? (
        <h2 className="text-base font-semibold tracking-tight text-zinc-900 md:text-lg">
          {props.title}
        </h2>
      ) : null}

      {props.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-8 text-center text-zinc-500">
          <ShoppingBag className="size-6 opacity-50" aria-hidden />
          <p className="mt-2 text-xs">暫無商品資料，請於 Schema 或 AI 對話中加入商品項目</p>
        </div>
      ) : (
        <div className={`grid grid-cols-2 gap-3 md:gap-4 ${DESKTOP_GRID_COLUMNS[props.columns]}`}>
          {props.items.map((item) => {
            const isAdded = addedItemIds.has(item.id);
            return (
              <article
                key={item.id}
                className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white transition-shadow hover:shadow-xs"
              >
                <div className="relative aspect-square w-full overflow-hidden bg-zinc-100">
                  <SafeImage src={item.imageUrl} alt={item.name} className="object-cover" />
                </div>

                <div className="flex flex-1 flex-col p-3">
                  <h3 className="line-clamp-2 text-xs font-medium leading-snug text-zinc-900 sm:text-sm">
                    {item.name}
                  </h3>

                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-sm font-bold text-zinc-950 sm:text-base">
                      {formatCurrency(item.price)}
                    </span>
                    {item.compareAtPrice !== null && item.compareAtPrice > item.price ? (
                      <span className="text-xs text-zinc-400 line-through">
                        {formatCurrency(item.compareAtPrice)}
                      </span>
                    ) : null}
                  </div>

                  {item.rating !== null ? (
                    <div className="mt-1.5 flex items-center gap-1 text-[11px] text-zinc-500">
                      <Star className="size-3 fill-amber-400 text-amber-400" aria-hidden />
                      <span className="font-medium text-zinc-700">{item.rating.toFixed(1)}</span>
                      {item.reviewCount !== null ? <span>({item.reviewCount})</span> : null}
                    </div>
                  ) : null}

                  <div className="mt-auto pt-3">
                    <button
                      type="button"
                      onClick={() => handleAddToCart(item.id)}
                      className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        isAdded
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-900 hover:text-white'
                      }`}
                    >
                      {isAdded ? <Check className="size-3.5" aria-hidden /> : null}
                      {isAdded ? '已加入' : props.ctaText}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
