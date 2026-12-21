import { z } from 'zod';
import { type Component, type ComponentType } from '@/schemas/page';
import {
  COMPONENT_CATEGORY_LABELS,
  COMPONENT_REGISTRY,
  REGISTERED_COMPONENT_TYPES,
  type ComponentCategory,
} from '@/schemas/registry';

/**
 * ─────────────────────────────────────────────────────────────
 * Read-Only Component Registry Exporter
 * ─────────────────────────────────────────────────────────────
 * 將 `COMPONENT_REGISTRY` 轉換為標準 JSON Schema + `defaultProps` 快照，
 * 供 MCP `schema://components/registry` 資源與開發者檢視器共同讀取。
 */

export type ExportedComponentSpec = {
  readonly type: ComponentType;
  readonly displayName: string;
  readonly description: string;
  readonly category: ComponentCategory;
  readonly categoryLabel: string;
  readonly defaultProps: Component['props'];
  readonly propsJsonSchema: unknown;
  readonly componentJsonSchema: unknown;
};

export type ComponentRegistryResourcePayload = {
  readonly name: 'schema-craft-component-registry';
  readonly version: '1.0.0';
  readonly policy: 'code-as-schema-readonly';
  readonly totalComponents: number;
  readonly components: readonly ExportedComponentSpec[];
};

function toPlainJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

export function exportComponentRegistryPayload(): ComponentRegistryResourcePayload {
  const components: ExportedComponentSpec[] = REGISTERED_COMPONENT_TYPES.map((type) => {
    const entry = COMPONENT_REGISTRY[type];
    return {
      type: entry.type,
      displayName: entry.displayName,
      description: entry.description,
      category: entry.category,
      categoryLabel: COMPONENT_CATEGORY_LABELS[entry.category],
      defaultProps: structuredClone(entry.defaultProps),
      propsJsonSchema: toPlainJson(z.toJSONSchema(entry.propsSchema)),
      componentJsonSchema: toPlainJson(z.toJSONSchema(entry.componentSchema)),
    };
  });

  return {
    name: 'schema-craft-component-registry',
    version: '1.0.0',
    policy: 'code-as-schema-readonly',
    totalComponents: components.length,
    components,
  };
}
