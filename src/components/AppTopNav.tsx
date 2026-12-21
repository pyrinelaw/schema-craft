'use client';

import Link from 'next/link';
import { BookOpen, FlaskConical, LayoutGrid, Sliders } from 'lucide-react';

export type AppNavSection = 'pages' | 'studio' | 'registry' | 'playground';

export type AppTopNavProps = {
  readonly active: AppNavSection;
  readonly studioPageId?: string;
  readonly onNavigate?: (targetSection: AppNavSection) => void;
};

const DEFAULT_STUDIO_PAGE_ID = 'summer-flash-sale';

export function AppTopNav({
  active,
  studioPageId = DEFAULT_STUDIO_PAGE_ID,
  onNavigate,
}: AppTopNavProps) {
  const navItems: ReadonlyArray<{
    readonly id: AppNavSection;
    readonly label: string;
    readonly href: string;
    readonly Icon: typeof LayoutGrid;
  }> = [
    {
      id: 'pages',
      label: 'Page List',
      href: '/',
      Icon: LayoutGrid,
    },
    {
      id: 'studio',
      label: 'Builder Studio',
      href: `/studio/${encodeURIComponent(studioPageId)}`,
      Icon: Sliders,
    },
    {
      id: 'registry',
      label: 'Component Registry',
      href: '/registry',
      Icon: BookOpen,
    },
    {
      id: 'playground',
      label: 'Schema Playground',
      href: '/playground',
      Icon: FlaskConical,
    },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-100/80 p-1"
    >
      {navItems.map(({ id, label, href, Icon }) => {
        const isActive = active === id;
        return (
          <Link
            key={id}
            href={href}
            onClick={() => onNavigate?.(id)}
            aria-current={isActive ? 'page' : undefined}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              isActive
                ? 'bg-zinc-900 text-white shadow-2xs'
                : 'text-zinc-600 hover:bg-white/75 hover:text-zinc-900'
            }`}
          >
            <Icon className="size-3.5" aria-hidden />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
