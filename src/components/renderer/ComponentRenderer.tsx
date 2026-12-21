'use client';

import { Layers } from 'lucide-react';
import { z } from 'zod';
import { ComponentSchema, type Component } from '@/schemas/page';
import { BannerView } from './BannerView';
import { CategoryNavView } from './CategoryNavView';
import { ComponentDegradedCard, ComponentErrorBoundary } from './ComponentErrorBoundary';
import { CountdownTimerView } from './CountdownTimerView';
import { CouponListView } from './CouponListView';
import { FeatureHighlightsView } from './FeatureHighlightsView';
import { FlashSaleView } from './FlashSaleView';
import { ProductGridView } from './ProductGridView';
import { RichTextView } from './RichTextView';

const ComponentMetaProbeSchema = z.object({
  id: z.string().min(1).catch('unknown'),
  type: z.string().min(1).catch('UnknownComponent'),
});

type ComponentViewSwitchProps = {
  readonly component: Component;
};

function ComponentViewSwitch({ component }: ComponentViewSwitchProps) {
  switch (component.type) {
    case 'Banner':
      return <BannerView props={component.props} />;
    case 'ProductGrid':
      return <ProductGridView props={component.props} />;
    case 'CouponList':
      return <CouponListView props={component.props} />;
    case 'FlashSale':
      return <FlashSaleView props={component.props} />;
    case 'RichText':
      return <RichTextView props={component.props} />;
    case 'CountdownTimer':
      return <CountdownTimerView props={component.props} />;
    case 'CategoryNav':
      return <CategoryNavView props={component.props} />;
    case 'FeatureHighlights':
      return <FeatureHighlightsView props={component.props} />;
    default: {
      const exhaustiveCheck: never = component;
      return exhaustiveCheck;
    }
  }
}

export type ComponentRendererProps = {
  readonly component: unknown;
  readonly isSelected?: boolean;
  readonly isHovered?: boolean;
  readonly onSelect?: (componentId: string) => void;
  readonly onHover?: (componentId: string | null) => void;
};

/**
 * 單一組件渲染器：
 * 1. 先透過 ComponentSchema.safeParse() 校驗，攔截非法／缺漏欄位并就地降級。
 * 2. 再將實際渲染包覆於獨立 ComponentErrorBoundary 內，隔離任何運行時異常。
 */
export function ComponentRenderer({
  component,
  isSelected = false,
  isHovered = false,
  onSelect,
  onHover,
}: ComponentRendererProps) {
  const parsed = ComponentSchema.safeParse(component);

  if (!parsed.success) {
    const metaResult = ComponentMetaProbeSchema.safeParse(component);
    const componentId = metaResult.success ? metaResult.data.id : 'unknown';
    const componentType = metaResult.success ? metaResult.data.type : 'UnknownComponent';
    const issueDetails = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );

    return (
      <ComponentDegradedCard
        componentId={componentId}
        componentType={componentType}
        title="Schema Validation Failed (Malformed Payload Blocked)"
        details={issueDetails}
      />
    );
  }

  const validComponent = parsed.data;
  const isInteractive = Boolean(onSelect || onHover);
  const ringClass = isSelected
    ? 'ring-2 ring-indigo-600 ring-offset-2'
    : isHovered
      ? 'ring-1 ring-indigo-300 ring-offset-1'
      : '';

  return (
    <div
      data-component-id={validComponent.id}
      data-component-type={validComponent.type}
      onClick={
        onSelect
          ? (event) => {
              event.stopPropagation();
              onSelect(validComponent.id);
            }
          : undefined
      }
      onMouseEnter={onHover ? () => onHover(validComponent.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
      className={`rounded-2xl transition-shadow ${isInteractive ? 'cursor-pointer' : ''} ${ringClass}`}
    >
      <ComponentErrorBoundary
        componentId={validComponent.id}
        componentType={validComponent.type}
      >
        <ComponentViewSwitch component={validComponent} />
      </ComponentErrorBoundary>
    </div>
  );
}

export type PageComponentsRendererProps = {
  readonly components: readonly unknown[];
  readonly selectedComponentId?: string | null;
  readonly hoveredComponentId?: string | null;
  readonly onSelectComponent?: (componentId: string) => void;
  readonly onHoverComponent?: (componentId: string | null) => void;
};

/**
 * 渲染頁面完整組件列表，每個區塊彼此隔離，單一異常絕不影響相鄰區塊。
 */
export function PageComponentsRenderer({
  components,
  selectedComponentId = null,
  hoveredComponentId = null,
  onSelectComponent,
  onHoverComponent,
}: PageComponentsRendererProps) {
  if (components.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-200 bg-zinc-50 px-6 py-16 text-center text-zinc-500">
        <Layers className="size-8 opacity-40" aria-hidden />
        <p className="mt-3 text-sm font-medium text-zinc-700">No components to preview</p>
        <p className="mt-1 text-xs text-zinc-500">
          Switch to Draft mode or add components in Builder Studio
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {components.map((component, index) => {
        const probe = ComponentMetaProbeSchema.safeParse(component);
        const key = probe.success && probe.data.id !== 'unknown' ? probe.data.id : `slot-${index}`;
        const componentId = probe.success ? probe.data.id : null;

        return (
          <ComponentRenderer
            key={key}
            component={component}
            isSelected={componentId !== null && componentId === selectedComponentId}
            isHovered={componentId !== null && componentId === hoveredComponentId}
            onSelect={onSelectComponent}
            onHover={onHoverComponent}
          />
        );
      })}
    </div>
  );
}
