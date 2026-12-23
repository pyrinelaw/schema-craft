import { AppTopNav, type AppNavSection } from '@/components/AppTopNav';
import { BrandLogo } from '@/components/BrandLogo';

export type AppHeaderProps = {
  readonly active: AppNavSection;
  readonly studioPageId?: string;
  readonly onNavigate?: (targetSection: AppNavSection) => void;
};

/**
 * 全站四頁統一一級頂欄（Page List / Builder Studio / Component Registry / Schema Playground）：
 * 駐留於 `(workspace)/layout.tsx`，切換頁面時常駐不卸載、零閃動與零位移。
 */
export function AppHeader({ active, studioPageId, onNavigate }: AppHeaderProps) {
  return (
    <header
      data-active-section={active}
      className="w-full shrink-0 border-b border-zinc-200 bg-white"
    >
      <div className="flex w-full flex-wrap items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
        <BrandLogo size="sm" />
        <AppTopNav
          active={active}
          studioPageId={studioPageId}
          onNavigate={onNavigate}
        />
      </div>
    </header>
  );
}
