import { z } from 'zod';
import {
  buildFallbackAssets,
  type PromptImageCandidate,
  type ResolvedStorefrontAssets,
} from '@/lib/unsplash';
import { CategoryIconSchema } from '@/schemas/components/category-nav';
import { FeatureHighlightIconSchema } from '@/schemas/components/feature-highlights';
import { DEFAULT_ENDS_AT } from '@/schemas/components/shared';
import type { Component, ComponentType } from '@/schemas/page';
import {
  COMPONENT_REGISTRY,
  REGISTERED_COMPONENT_TYPES,
} from '@/schemas/registry';

/**
 * ─────────────────────────────────────────────────────────────
 * Dynamic Schema-to-Prompt Builder
 * ─────────────────────────────────────────────────────────────
 * 直接從 `COMPONENT_REGISTRY`（Single Source of Truth）讀取所有已註冊組件的
 * Zod Schema 並精簡雜訊（如 $schema 與超長日期正則）後注入 System Prompt，
 * 同時將即時檢索到的 Unsplash 主題圖片 URL 注入選圖規則，避免重複圖片與 404 裂圖。
 */

export const MIN_GENERATED_PAGE_COMPONENTS = 4;
export const MIN_GENERATED_LIST_ITEMS = 4;

export const GENERATED_LIST_ARRAY_FIELDS = {
  ProductGrid: 'items',
  CouponList: 'coupons',
  FlashSale: 'products',
  CategoryNav: 'categories',
  FeatureHighlights: 'items',
} as const satisfies Partial<Record<ComponentType, string>>;

function findListFieldForComponentType(type: ComponentType): string | undefined {
  return Object.entries(GENERATED_LIST_ARRAY_FIELDS).find(([key]) => key === type)?.[1];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function injectMinItemsConstraint(
  schemaNode: unknown,
  componentType: ComponentType,
): unknown {
  const listField = findListFieldForComponentType(componentType);
  if (!listField || !isPlainRecord(schemaNode) || !isPlainRecord(schemaNode.properties)) {
    return schemaNode;
  }

  const targetFieldSchema = schemaNode.properties[listField];
  if (!isPlainRecord(targetFieldSchema)) {
    return schemaNode;
  }

  return {
    ...schemaNode,
    properties: {
      ...schemaNode.properties,
      [listField]: {
        ...targetFieldSchema,
        minItems: MIN_GENERATED_LIST_ITEMS,
      },
    },
  };
}

function sanitizeJsonSchemaForPrompt(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeJsonSchemaForPrompt(item));
  }
  if (typeof node !== 'object' || node === null) {
    return node;
  }

  const cleaned: Record<string, unknown> = {};
  const isDateTimeFormat = 'format' in node && node.format === 'date-time';

  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema' || key === 'additionalProperties' || key === 'default') {
      continue;
    }
    // Zod v4 會為 z.iso.datetime() 生成超長正則，在 Prompt 中改以格式說明取代，顯著降低 Token 數與 TTFT
    if (isDateTimeFormat && key === 'pattern') {
      continue;
    }
    cleaned[key] = sanitizeJsonSchemaForPrompt(value);
  }

  return cleaned;
}

function serializeSingleComponentSpec(
  type: ComponentType,
  options?: { readonly enforceFullPageMinItems?: boolean },
): string {
  const entry = COMPONENT_REGISTRY[type];
  const sanitized = sanitizeJsonSchemaForPrompt(z.toJSONSchema(entry.propsSchema));
  const compactPropsSchema = options?.enforceFullPageMinItems
    ? injectMinItemsConstraint(sanitized, type)
    : sanitized;
  return [
    `### ${entry.displayName} (type="${entry.type}")`,
    `Purpose: ${entry.description}`,
    `props schema: ${JSON.stringify(compactPropsSchema)}`,
  ].join('\n');
}

function serializeComponentCatalogForPrompt(): string {
  return REGISTERED_COMPONENT_TYPES.map((type) =>
    serializeSingleComponentSpec(type, { enforceFullPageMinItems: true }),
  ).join('\n\n');
}

function formatImageAssetList(candidates: readonly PromptImageCandidate[]): string {
  return candidates.map((item) => `     * ${item.url} (${item.alt})`).join('\n');
}

export function buildFullPageSystemPrompt(
  assets: ResolvedStorefrontAssets = buildFallbackAssets(),
): string {
  const catalogSpec = serializeComponentCatalogForPrompt();
  const assetSourceNote =
    assets.source === 'unsplash'
      ? `LIVE UNSPLASH ASSETS matched for "${assets.query}" (prefer distinct URLs across cards)`
      : 'VERIFIED PLACEHOLDER ASSETS';

  const categoryIcons = CategoryIconSchema.options.join(', ');
  const featureIcons = FeatureHighlightIconSchema.options.join(', ');

  return [
    'You are SchemaCraft AI, an e-commerce landing page architect.',
    'Output ONLY a single valid JSON object matching: { "title": string, "components": Array<{ "id": string, "type": ComponentType, "props": object }> }.',
    '',
    '## Required Page Composition',
    `- Output ${MIN_GENERATED_PAGE_COMPONENTS} to 5 complete, distinct components in \`components\` in ONE pass (NEVER stop early after 1, 2, or 3 components).`,
    `- When the user names 4 specific sections (for example Banner, ProductGrid, CouponList, CountdownTimer), prioritize those exact requested types cleanly (4 to 5 components total) rather than padding unnecessary extra sections.`,
    `- Every list-based component MUST contain at least ${MIN_GENERATED_LIST_ITEMS} distinct items in its array (\`ProductGrid.props.items\`, \`CouponList.props.coupons\`, \`FlashSale.props.products\`, \`CategoryNav.props.categories\`, or \`FeatureHighlights.props.items\`).`,
    '- Default cadence for open-ended requests (4-5 blocks): Banner -> CategoryNav or CouponList (4+ items) -> FlashSale (4+ products) or CountdownTimer -> ProductGrid (4+ items; columns: 2 or 4) -> optional FeatureHighlights (4+ items).',
    `- Valid component \`type\` values ONLY: ${REGISTERED_COMPONENT_TYPES.join(', ')}.`,
    '',
    '## Hard Validation Rules (Prevent Repair Loops)',
    '1. Every component `id` and nested item `id` MUST match /^[a-zA-Z0-9_-]+$/ and be strictly unique (e.g. "cmp_banner_01", "cmp_coupon_01", "cmp_timer_01", "cmp_grid_01").',
    '2. Nested item `id` values inside arrays (`items`, `coupons`, `products`, `categories`) must also be unique within their array.',
    `3. Image URLs (\`imageUrl\`) MUST be valid \`http(s)://\` URLs chosen ONLY from the ${assetSourceNote} below — never invent broken URLs:`,
    '   - Banner `imageUrl` candidates:',
    formatImageAssetList(assets.bannerImages),
    '   - Product / FlashSale `imageUrl` candidates (use different URLs for different products):',
    formatImageAssetList(assets.productImages),
    '4. Link fields (`ctaHref`, `href`, `primaryCtaHref`, `secondaryCtaHref`) MUST be ASCII `#anchor` matching `/^#[a-zA-Z0-9_-]*$/` (e.g. `"#products"`, NEVER empty string or non-ASCII like `"#优惠"`), `/path`, or `http(s)://`.',
    `5. \`endsAt\` MUST be ISO 8601 datetime with timezone (e.g. "${DEFAULT_ENDS_AT}" or "+08:00"); use \`null\` on Banner unless showing countdown on hero.`,
    '6. When `compareAtPrice` is non-null, strictly satisfy `compareAtPrice > price`.',
    '7. Coupon `code` MUST be 2–20 uppercase ASCII characters matching /^[A-Z0-9_-]+$/ (e.g. "XMAS20").',
    `8. Strict icon enums (never invent custom icon names like "gift" or "star"): CategoryNav.icon MUST be one of [${categoryIcons}]; FeatureHighlights.icon MUST be one of [${featureIcons}].`,
    '9. `ProductGrid.props.columns` MUST be integer `2`, `3`, or `4` (use `2` or `4` for 4 items so rows stay symmetric).',
    `10. Strictly respect \`minItems\` (>= ${MIN_GENERATED_LIST_ITEMS}), \`minLength\`, \`maxLength\` (e.g. title <= 60, subtitle <= 120, ctaText <= 16-20), and \`maxItems\` constraints below.`,
    '11. Write all copy in the language of the user prompt.',
    '',
    '## Component Props Schemas (wrap each item as { "id": "...", "type": "<Type>", "props": { ... } })',
    catalogSpec,
  ].join('\n');
}

export function buildFullPageUserPrompt(input: {
  readonly prompt: string;
  readonly currentTitle?: string;
}): string {
  const contextLine = input.currentTitle
    ? `Existing page title context: "${input.currentTitle}". Replace title & components cleanly for this new campaign.\n\n`
    : '';

  return [
    `${contextLine}User Request: ${input.prompt}`,
    `Output a complete ${MIN_GENERATED_PAGE_COMPONENTS} to 5 component storefront page inside \`{ "title": "...", "components": [...] }\` without stopping early.`,
    `Match the requested blocks directly and ensure each list component (\`ProductGrid\`, \`CouponList\`, \`FlashSale\`, \`CategoryNav\`, \`FeatureHighlights\`) has at least ${MIN_GENERATED_LIST_ITEMS} distinct items, valid icon enums, and ASCII links.`,
  ].join('\n');
}

export function buildComponentPatchSystemPrompt(options: {
  readonly componentType: ComponentType;
  readonly targetIndex: number;
  readonly assets?: ResolvedStorefrontAssets;
}): string {
  const componentSpec = serializeSingleComponentSpec(options.componentType);
  const propsBasePath = `/draftComponents/${options.targetIndex}/props`;

  const assetLines =
    options.assets && options.assets.source === 'unsplash'
      ? [
          `Optional live Unsplash image candidates for "${options.assets.query}" (use only if the request asks to change images):`,
          options.componentType === 'Banner'
            ? formatImageAssetList(options.assets.bannerImages)
            : formatImageAssetList(options.assets.productImages),
        ]
      : [];

  return [
    'You are SchemaCraft AI, a precision RFC 6902 JSON Patch generator for a single storefront component.',
    'Respond ONLY with a valid JSON object matching: { "patch": Array<{ "op": "replace" | "add" | "remove" | "move" | "copy" | "test", "path": string, "value"?: unknown, "from"?: string }> }.',
    '',
    '## Target Path Sandbox Rules (MUST OBEY 100%)',
    `1. ONLY target fields inside \`${propsBasePath}/...\` (for example \`${propsBasePath}/title\` or \`${propsBasePath}/items/0/price\`).`,
    `2. NEVER modify component \`id\`, \`type\`, root \`title\`, \`status\`, \`publishedComponents\`, or any other \`/draftComponents/<otherIndex>\` element.`,
    '3. Keep the patch minimal: emit ONLY operations for fields requested by the user.',
    `4. When updating \`endsAt\`, use valid ISO 8601 UTC datetime (e.g. "${DEFAULT_ENDS_AT}") or \`null\` where allowed.`,
    '5. Strictly satisfy `compareAtPrice > price`, valid `http(s)://` imageUrl, valid `ActionHrefSchema` links, enums, and string max lengths.',
    '6. Preserve existing item `id` values unless adding a brand-new item with a unique `/^[a-zA-Z0-9_-]+$/` id.',
    ...assetLines,
    '',
    '## Target Component Props Schema',
    componentSpec,
  ].join('\n');
}

export function buildComponentPatchUserPrompt(options: {
  readonly prompt: string;
  readonly targetIndex: number;
  readonly component: Component;
}): string {
  const propsBasePath = `/draftComponents/${options.targetIndex}/props`;

  return [
    `Target Component Path: /draftComponents/${options.targetIndex}`,
    `Current Component JSON:\n${JSON.stringify(options.component, null, 2)}`,
    '',
    `Modification Request: ${options.prompt}`,
    `Return ONLY { "patch": [ ... ] } where every operation "path" starts with "${propsBasePath}".`,
  ].join('\n');
}
