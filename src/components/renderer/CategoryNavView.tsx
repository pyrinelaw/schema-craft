import {
  Footprints,
  Glasses,
  Percent,
  Shirt,
  ShoppingBag,
  Sparkles,
  Tag,
  Watch,
  type LucideIcon,
} from 'lucide-react';
import type { CategoryIcon, CategoryNavProps } from '@/schemas/components/category-nav';
import { SafeImage, toSafeHref } from './shared';

const CATEGORY_ICON_MAP: Record<CategoryIcon, LucideIcon> = {
  sparkles: Sparkles,
  tag: Tag,
  'shopping-bag': ShoppingBag,
  shirt: Shirt,
  footprints: Footprints,
  glasses: Glasses,
  watch: Watch,
  percent: Percent,
};

type CategoryNavViewProps = {
  readonly props: CategoryNavProps;
};

export function CategoryNavView({ props }: CategoryNavViewProps) {
  return (
    <nav aria-label={props.title || 'Category navigation'} className="space-y-3">
      {props.title ? (
        <h2 className="text-base font-semibold tracking-tight text-zinc-900 md:text-lg">
          {props.title}
        </h2>
      ) : null}

      {props.categories.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-5 text-center text-xs text-zinc-500">
          暫無分類項目
        </div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-1 md:flex-wrap md:gap-2.5 md:overflow-visible md:pb-0">
          {props.categories.map((category) => {
            const Icon = CATEGORY_ICON_MAP[category.icon] ?? Tag;
            return (
              <a
                key={category.id}
                href={toSafeHref(category.href)}
                className="group flex shrink-0 flex-col items-center gap-1.5 md:flex-row md:gap-2 md:rounded-lg md:border md:border-zinc-200 md:bg-white md:px-4 md:py-2 md:transition-colors md:hover:border-zinc-900"
              >
                <span className="relative flex size-12 items-center justify-center overflow-hidden rounded-full border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors group-hover:border-zinc-900 md:size-4 md:border-0 md:bg-transparent">
                  {category.imageUrl ? (
                    <SafeImage
                      src={category.imageUrl}
                      alt={category.label}
                      className="object-cover"
                    />
                  ) : (
                    <Icon className="size-5 md:size-4" aria-hidden />
                  )}
                </span>
                <span className="max-w-[4.5rem] truncate text-[11px] font-medium text-zinc-700 group-hover:text-zinc-950 md:max-w-none md:text-sm">
                  {category.label}
                </span>
              </a>
            );
          })}
        </div>
      )}
    </nav>
  );
}
