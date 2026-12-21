import {
  exportComponentRegistryPayload,
  type ExportedComponentSpec,
} from '@/lib/registry-export';
import type { Component, ComponentType } from '@/schemas/page';
import type { ComponentCategory } from '@/schemas/registry';

/**
 * ─────────────────────────────────────────────────────────────
 * Read-Only Registry Inspector Formatters
 * ─────────────────────────────────────────────────────────────
 * 由 `exportComponentRegistryPayload()`（Single Source of Truth）即時推導：
 * 1. `z.infer` 等價 TypeScript 型別字串
 * 2. Zod 規則 DSL 定義摘要
 * 3. 可表格化檢視的欄位約束清單
 */

export type InspectedFieldRow = {
  readonly name: string;
  readonly tsType: string;
  readonly required: boolean;
  readonly constraints: readonly string[];
  readonly defaultValue: string;
  readonly description: string;
};

export type InspectedComponentSpec = {
  readonly type: ComponentType;
  readonly displayName: string;
  readonly description: string;
  readonly category: ComponentCategory;
  readonly categoryLabel: string;
  readonly defaultProps: Component['props'];
  readonly propsJsonSchema: Record<string, unknown>;
  readonly componentJsonSchema: Record<string, unknown>;
  readonly inferredTypeCode: string;
  readonly zodDefinitionCode: string;
  readonly fields: readonly InspectedFieldRow[];
};

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatSchemaToTsType(node: unknown, indentLevel = 0): string {
  if (!isJsonRecord(node)) return 'unknown';

  if (Array.isArray(node.enum) && node.enum.length > 0) {
    return node.enum.map((item) => JSON.stringify(item)).join(' | ');
  }

  if ('const' in node && node.const !== undefined) {
    return JSON.stringify(node.const);
  }

  if (Array.isArray(node.anyOf) && node.anyOf.length > 0) {
    const branches = node.anyOf.map((branch) =>
      formatSchemaToTsType(branch, indentLevel),
    );
    return Array.from(new Set(branches)).join(' | ');
  }

  if (node.type === 'null') return 'null';
  if (node.type === 'boolean') return 'boolean';
  if (node.type === 'number' || node.type === 'integer') return 'number';
  if (node.type === 'string') return 'string';

  if (node.type === 'array') {
    const itemType = formatSchemaToTsType(node.items, indentLevel);
    return itemType.includes('\n') || itemType.includes(' | ')
      ? `Array<${itemType}>`
      : `${itemType}[]`;
  }

  if (node.type === 'object' && isJsonRecord(node.properties)) {
    const pad = '  '.repeat(indentLevel + 1);
    const closePad = '  '.repeat(indentLevel);
    const entries = Object.entries(node.properties).map(([key, propNode]) => {
      const propTs = formatSchemaToTsType(propNode, indentLevel + 1);
      return `${pad}${key}: ${propTs};`;
    });
    return `{\n${entries.join('\n')}\n${closePad}}`;
  }

  return 'unknown';
}

function collectConstraints(node: unknown): string[] {
  if (!isJsonRecord(node)) return [];
  const rules: string[] = [];

  if (typeof node.minLength === 'number') rules.push(`min(${node.minLength})`);
  if (typeof node.maxLength === 'number') rules.push(`max(${node.maxLength})`);
  if (typeof node.minimum === 'number') rules.push(`>= ${node.minimum}`);
  if (typeof node.maximum === 'number') rules.push(`<= ${node.maximum}`);
  if (typeof node.minItems === 'number') rules.push(`minItems(${node.minItems})`);
  if (typeof node.maxItems === 'number') rules.push(`maxItems(${node.maxItems})`);
  if (node.format === 'uri') rules.push('http(s) URL');
  if (node.format === 'date-time') rules.push('ISO 8601 UTC');
  if (typeof node.pattern === 'string' && node.format !== 'date-time') {
    rules.push(`regex(${node.pattern})`);
  }
  if (Array.isArray(node.enum)) {
    rules.push(`enum(${node.enum.map((v) => String(v)).join(' | ')})`);
  }
  if (Array.isArray(node.anyOf)) {
    const nonNull = node.anyOf.filter(
      (branch) => !(isJsonRecord(branch) && branch.type === 'null'),
    );
    const hasNull = node.anyOf.some(
      (branch) => isJsonRecord(branch) && branch.type === 'null',
    );
    if (hasNull) rules.push('nullable');
    for (const branch of nonNull) {
      for (const nestedRule of collectConstraints(branch)) {
        if (!rules.includes(nestedRule)) rules.push(nestedRule);
      }
    }
  }
  if (node.type === 'array' && isJsonRecord(node.items)) {
    rules.push('item unique id');
  }

  return rules;
}

function formatJsonNodeToZodDsl(node: unknown, indentLevel = 0): string {
  if (!isJsonRecord(node)) return 'z.unknown()';

  if (Array.isArray(node.enum) && node.enum.length > 0) {
    return `z.enum([${node.enum.map((v) => JSON.stringify(v)).join(', ')}])`;
  }

  if ('const' in node && node.const !== undefined) {
    return `z.literal(${JSON.stringify(node.const)})`;
  }

  if (Array.isArray(node.anyOf) && node.anyOf.length > 0) {
    const hasNull = node.anyOf.some(
      (branch) => isJsonRecord(branch) && branch.type === 'null',
    );
    const nonNull = node.anyOf.filter(
      (branch) => !(isJsonRecord(branch) && branch.type === 'null'),
    );

    let expr: string;
    if (nonNull.length === 1) {
      expr = formatJsonNodeToZodDsl(nonNull[0], indentLevel);
    } else {
      expr = `z.union([${nonNull.map((b) => formatJsonNodeToZodDsl(b, indentLevel)).join(', ')}])`;
    }
    if (hasNull) expr += '.nullable()';
    if ('default' in node && node.default !== undefined) {
      expr += `.default(${JSON.stringify(node.default)})`;
    }
    return expr;
  }

  if (node.type === 'string') {
    let expr =
      node.format === 'uri'
        ? 'z.httpUrl()'
        : node.format === 'date-time'
          ? 'z.iso.datetime()'
          : 'z.string()';
    if (typeof node.minLength === 'number') expr += `.min(${node.minLength})`;
    if (typeof node.maxLength === 'number') expr += `.max(${node.maxLength})`;
    if (typeof node.pattern === 'string' && node.format !== 'date-time') {
      expr += `.regex(/${node.pattern}/)`;
    }
    if ('default' in node && node.default !== undefined) {
      expr += `.default(${JSON.stringify(node.default)})`;
    }
    return expr;
  }

  if (node.type === 'number' || node.type === 'integer') {
    let expr = node.type === 'integer' ? 'z.number().int()' : 'z.number()';
    if (typeof node.minimum === 'number') expr += `.min(${node.minimum})`;
    if (typeof node.maximum === 'number') expr += `.max(${node.maximum})`;
    if ('default' in node && node.default !== undefined) {
      expr += `.default(${JSON.stringify(node.default)})`;
    }
    return expr;
  }

  if (node.type === 'boolean') {
    let expr = 'z.boolean()';
    if ('default' in node && node.default !== undefined) {
      expr += `.default(${JSON.stringify(node.default)})`;
    }
    return expr;
  }

  if (node.type === 'array') {
    const inner = formatJsonNodeToZodDsl(node.items, indentLevel);
    let expr = `z.array(${inner})`;
    if (typeof node.minItems === 'number') expr += `.min(${node.minItems})`;
    if (typeof node.maxItems === 'number') expr += `.max(${node.maxItems})`;
    if ('default' in node && node.default !== undefined) {
      expr += `.default(${JSON.stringify(node.default)})`;
    }
    return expr;
  }

  if (node.type === 'object' && isJsonRecord(node.properties)) {
    const pad = '  '.repeat(indentLevel + 1);
    const closePad = '  '.repeat(indentLevel);
    const lines = Object.entries(node.properties).map(([key, propNode]) => {
      return `${pad}${key}: ${formatJsonNodeToZodDsl(propNode, indentLevel + 1)},`;
    });
    return `z.object({\n${lines.join('\n')}\n${closePad}})`;
  }

  return 'z.unknown()';
}

function buildInspectedSpec(spec: ExportedComponentSpec): InspectedComponentSpec {
  const propsJsonSchema = isJsonRecord(spec.propsJsonSchema)
    ? spec.propsJsonSchema
    : {};
  const componentJsonSchema = isJsonRecord(spec.componentJsonSchema)
    ? spec.componentJsonSchema
    : {};

  const requiredSet = new Set<string>(
    Array.isArray(propsJsonSchema.required)
      ? propsJsonSchema.required.filter((item): item is string => typeof item === 'string')
      : [],
  );

  const properties = isJsonRecord(propsJsonSchema.properties)
    ? propsJsonSchema.properties
    : {};

  const fields: InspectedFieldRow[] = Object.entries(properties).map(
    ([fieldName, fieldSchema]) => {
      const schemaRecord = isJsonRecord(fieldSchema) ? fieldSchema : {};
      const hasDefault = 'default' in schemaRecord && schemaRecord.default !== undefined;
      return {
        name: fieldName,
        tsType: formatSchemaToTsType(fieldSchema, 0).replace(/\n\s*/g, ' '),
        required: requiredSet.has(fieldName),
        constraints: collectConstraints(fieldSchema),
        defaultValue: hasDefault ? JSON.stringify(schemaRecord.default) : '-',
        description:
          typeof schemaRecord.description === 'string'
            ? schemaRecord.description
            : '',
      };
    },
  );

  const propsTypeName = `${spec.displayName}Props`;
  const componentTypeName = `${spec.displayName}Component`;
  const propsSchemaName = `${spec.displayName}PropsSchema`;
  const componentSchemaName = `${spec.displayName}ComponentSchema`;

  const propsBody = formatSchemaToTsType(propsJsonSchema, 0);
  const inferredTypeCode = [
    `export type ${propsTypeName} = z.infer<typeof ${propsSchemaName}>;`,
    '',
    `// Resolved TypeScript Type`,
    `type ${propsTypeName} = ${propsBody};`,
    '',
    `export type ${componentTypeName} = {`,
    `  id: string;`,
    `  type: '${spec.type}';`,
    `  props: ${propsTypeName};`,
    `};`,
  ].join('\n');

  const zodObjectCode = formatJsonNodeToZodDsl(propsJsonSchema, 0);
  const zodDefinitionCode = [
    `export const ${propsSchemaName} = ${zodObjectCode};`,
    '',
    `export const ${componentSchemaName} = z.object({`,
    `  id: ComponentIdSchema,`,
    `  type: z.literal('${spec.type}'),`,
    `  props: ${propsSchemaName},`,
    `});`,
  ].join('\n');

  return {
    type: spec.type,
    displayName: spec.displayName,
    description: spec.description,
    category: spec.category,
    categoryLabel: spec.categoryLabel,
    defaultProps: spec.defaultProps,
    propsJsonSchema,
    componentJsonSchema,
    inferredTypeCode,
    zodDefinitionCode,
    fields,
  };
}

export function getInspectedComponentRegistry(): readonly InspectedComponentSpec[] {
  const payload = exportComponentRegistryPayload();
  return payload.components.map(buildInspectedSpec);
}
