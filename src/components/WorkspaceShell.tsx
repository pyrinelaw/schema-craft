'use client';

import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import type { AppNavSection } from '@/components/AppTopNav';

const DEFAULT_STUDIO_PAGE_ID = 'summer-flash-sale';

function resolveActiveSection(pathname: string): AppNavSection {
  if (pathname.startsWith('/studio')) return 'studio';
  if (pathname.startsWith('/registry')) return 'registry';
  if (pathname.startsWith('/playground')) return 'playground';
  return 'pages';
}

function extractStudioPageId(pathname: string): string | null {
  const match = pathname.match(/^\/studio\/([^/?#]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export type WorkspaceHeaderProps = {
  readonly defaultStudioPageId?: string;
};

/**
 * 工作台常駐頂欄容器（包於 `(workspace)/layout.tsx` 的獨立 `<Suspense>` 邊界內）：
 * 切換 `Page List`、`Builder Studio`、`Component Registry`、`Schema Playground` 時
 * 始終保持掛載不閃動，且不阻斷子路由預渲染。
 */
export function WorkspaceHeader({
  defaultStudioPageId = DEFAULT_STUDIO_PAGE_ID,
}: WorkspaceHeaderProps) {
  const pathname = usePathname() ?? '/';
  const activeSection = resolveActiveSection(pathname);
  const routeStudioPageId = extractStudioPageId(pathname);
  const [rememberedStudioPageId, setRememberedStudioPageId] = useState<string>(
    defaultStudioPageId,
  );

  const effectiveStudioPageId = routeStudioPageId ?? rememberedStudioPageId;

  const handleNavigate = () => {
    if (routeStudioPageId && routeStudioPageId !== rememberedStudioPageId) {
      setRememberedStudioPageId(routeStudioPageId);
    }
  };

  return (
    <AppHeader
      active={activeSection}
      studioPageId={effectiveStudioPageId}
      onNavigate={handleNavigate}
    />
  );
}
