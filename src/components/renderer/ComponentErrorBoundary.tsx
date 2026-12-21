'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export type ComponentDegradedCardProps = {
  readonly componentId: string;
  readonly componentType: string;
  readonly title: string;
  readonly details: readonly string[];
  readonly onRetry?: () => void;
};

/**
 * 單一組件異常時的統一降級卡片（供 ErrorBoundary 與 Schema 校驗防線共用）。
 * 僅在異常區塊原位降級，不影響頁面其餘區塊正常顯示。
 */
export function ComponentDegradedCard({
  componentId,
  componentType,
  title,
  details,
  onRetry,
}: ComponentDegradedCardProps) {
  return (
    <div
      role="alert"
      data-component-id={componentId}
      data-component-state="degraded"
      className="rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-rose-950 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
            <AlertTriangle className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-rose-950">{title}</span>
              <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-rose-800">
                {componentType}
              </span>
              <span className="font-mono text-[11px] text-rose-600">#{componentId}</span>
            </div>
            {details.length > 0 ? (
              <ul className="mt-2 space-y-1 text-xs leading-relaxed text-rose-800">
                {details.map((item, index) => (
                  <li key={`${index}-${item}`} className="break-all font-mono">
                    {item}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-800 transition-colors hover:bg-rose-100/60"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Retry Render
          </button>
        ) : null}
      </div>
    </div>
  );
}

type ComponentErrorBoundaryProps = {
  readonly componentId: string;
  readonly componentType: string;
  readonly children: ReactNode;
};

type ComponentErrorBoundaryState = {
  readonly error: Error | null;
};

/**
 * 組件級 React ErrorBoundary：攔截單一電商組件渲染期異常，
 * 避免局部異常擴散導致整個預覽頁面白屏。
 */
export class ComponentErrorBoundary extends Component<
  ComponentErrorBoundaryProps,
  ComponentErrorBoundaryState
> {
  state: ComponentErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ComponentErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ComponentErrorBoundary] component render failed', {
      componentId: this.props.componentId,
      componentType: this.props.componentType,
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (this.state.error) {
      return (
        <ComponentDegradedCard
          componentId={this.props.componentId}
          componentType={this.props.componentType}
          title="Component Render Error (Isolated by ErrorBoundary)"
          details={[this.state.error.message || 'Unknown rendering error']}
          onRetry={this.handleReset}
        />
      );
    }

    return this.props.children;
  }
}
