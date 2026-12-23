import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { connection } from 'next/server';
import { z } from 'zod';
import {
  deriveGeneratedPageSlug,
  generateValidatedStorefrontPage,
} from '@/lib/ai-generator';
import { exportComponentRegistryPayload } from '@/lib/registry-export';
import { getPageById, isStorageError, savePage } from '@/lib/storage';
import {
  PageDocumentSchema,
  PageIdSchema,
  type PageDocument,
} from '@/schemas/page';

/**
 * ─────────────────────────────────────────────────────────────
 * /api/mcp — Model Context Protocol (Streamable HTTP / SSE) Server
 * ─────────────────────────────────────────────────────────────
 * 採無狀態 Web Standard Streamable HTTP Transport，相容 Next.js App Router 與 Vercel Serverless：
 * - Resource: `schema://components/registry`（導出 8 個已註冊組件的 JSON Schema 與 `defaultProps`）
 * - Tool: `generate_storefront_page`（透過 Zod 防線與自愈修復生成頁面並寫入 Upstash Redis）
 */

// 顯式聲明路由最大執行預算 60s（配合 Serverless 同步執行上限）
export const maxDuration = 60;

const MCP_SERVER_NAME = 'schema-craft-mcp';
const MCP_SERVER_VERSION = '1.0.0';
const REGISTRY_RESOURCE_URI = 'schema://components/registry';
const PAGE_DESIGN_PROMPT_NAME = 'page_design';
const TOOL_EXECUTION_TIMEOUT_MS = 90_000;

const MCP_CORS_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
  'Cache-Control': 'no-store',
};

function withCorsHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(MCP_CORS_HEADERS)) {
    if (key === 'Cache-Control' && headers.has('Cache-Control')) {
      continue;
    }
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function resolvePublicOrigin(request: Request): string {
  const forwardedHost = request.headers.get('x-forwarded-host');
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedHost) {
    const protocol = forwardedProto?.split(',')[0]?.trim() || 'https';
    const host = forwardedHost.split(',')[0]?.trim();
    if (host) {
      return `${protocol}://${host}`;
    }
  }
  return new URL(request.url).origin;
}

async function normalizeMcpPostRequest(request: Request): Promise<Request> {
  const acceptHeader = request.headers.get('accept') ?? '';
  if (
    acceptHeader.includes('application/json') &&
    acceptHeader.includes('text/event-stream')
  ) {
    return request;
  }

  const headers = new Headers(request.headers);
  headers.set('accept', 'application/json, text/event-stream');
  const bodyText = await request.text();
  return new Request(request.url, {
    method: 'POST',
    headers,
    body: bodyText,
  });
}

function buildToolErrorResult(message: string, details?: Record<string, unknown>) {
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: details
          ? JSON.stringify({ error: message, ...details }, null, 2)
          : message,
      },
    ],
  };
}

const DEFAULT_PAGE_DESIGN_BRIEF = {
  campaignTheme: '圣诞节日活动页面',
  targetAudience: '年轻女性和适龄儿童',
  visualStyle: '页面使用红色+绿色+白色突出圣诞风味',
  copyTone: '文案需要让人感觉轻快舒适',
  requiredComponents: 'Banner、商品列表、优惠券和倒计时',
} as const;

type PageDesignPromptArgs = {
  readonly campaignTheme?: string;
  readonly targetAudience?: string;
  readonly visualStyle?: string;
  readonly copyTone?: string;
  readonly requiredComponents?: string;
};

function resolvePromptArg(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function buildPageDesignPromptText(args: PageDesignPromptArgs): string {
  const campaignTheme = resolvePromptArg(args.campaignTheme, DEFAULT_PAGE_DESIGN_BRIEF.campaignTheme);
  const targetAudience = resolvePromptArg(args.targetAudience, DEFAULT_PAGE_DESIGN_BRIEF.targetAudience);
  const visualStyle = resolvePromptArg(args.visualStyle, DEFAULT_PAGE_DESIGN_BRIEF.visualStyle);
  const copyTone = resolvePromptArg(args.copyTone, DEFAULT_PAGE_DESIGN_BRIEF.copyTone);
  const requiredComponents = resolvePromptArg(
    args.requiredComponents,
    DEFAULT_PAGE_DESIGN_BRIEF.requiredComponents,
  );

  return [
    `你是一名专业的电商营销策划师，现在你需要创建${campaignTheme}，请按照以下要求设计营销页面：`,
    '',
    `目标客户：${targetAudience}`,
    '',
    '1. 设计具有吸引力的 Banner 图片',
    `2. ${visualStyle}`,
    `3. ${copyTone}`,
    `4. 至少包含 ${requiredComponents}。`,
    '',
    `使用提示（SchemaCraft MCP）：请先读取资源 ${REGISTRY_RESOURCE_URI} 了解已注册的 8 个组件契约，再将以上营销设计需求传入工具 generate_storefront_page 生成通过 Zod 校验的建站页面。`,
  ].join('\n');
}

function createSchemaCraftMcpServer(publicOrigin: string): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  server.registerResource(
    'component-registry',
    REGISTRY_RESOURCE_URI,
    {
      title: 'SchemaCraft Component Registry',
      description:
        'Read-only catalog of all 8 registered e-commerce storefront components with Zod-derived JSON Schemas and factory defaultProps.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(exportComponentRegistryPayload(), null, 2),
        },
      ],
    }),
  );

  server.registerTool(
    'generate_storefront_page',
    {
      title: 'Generate E-Commerce Storefront Page',
      description:
        'Generate a schema-validated e-commerce storefront page from a natural language prompt using the 8 registered SchemaCraft components, run Zod self-correction guardrail, persist to Upstash Redis, and return live Preview & Studio URLs.',
      inputSchema: {
        prompt: z
          .string()
          .trim()
          .min(2)
          .max(2000)
          .describe(
            'Natural language description of the campaign theme, products, promotions, or layout needs',
          ),
        pageId: PageIdSchema.optional().describe(
          'Optional URL-safe lowercase kebab-case slug (e.g. "winter-sneaker-drop"). Auto-generated when omitted.',
        ),
        title: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe('Optional explicit human-readable title for the page'),
        publish: z
          .boolean()
          .default(false)
          .describe(
            'When true, also lock generated components into publishedComponents with status="published"',
          ),
        overwrite: z
          .boolean()
          .default(false)
          .describe(
            'When true, allow updating an existing page matching pageId. Defaults to false to protect existing demo/live pages.',
          ),
      },
    },
    async ({ prompt, pageId, title, publish, overwrite }, extra) => {
      try {
        if (pageId && !overwrite) {
          const existing = await getPageById(pageId);
          if (existing) {
            return buildToolErrorResult(
              `Page ID "${pageId}" already exists. Provide a different pageId or pass overwrite: true to replace it.`,
              { existingPageId: pageId, existingTitle: existing.title },
            );
          }
        }

        const targetPageId = pageId ?? deriveGeneratedPageSlug(prompt, title);
        const timeoutSignal = AbortSignal.timeout(TOOL_EXECUTION_TIMEOUT_MS);
        const combinedSignal = extra.signal
          ? AbortSignal.any([extra.signal, timeoutSignal])
          : timeoutSignal;

        const generated = await generateValidatedStorefrontPage({
          prompt,
          pageId: targetPageId,
          currentTitle: title,
          signal: combinedSignal,
        });

        if (!generated.ok) {
          return buildToolErrorResult(generated.message, {
            code: generated.code,
            issues: generated.issues ?? [],
            latencyMs: generated.latencyMs,
          });
        }

        const fallbackTitle = prompt.slice(0, 60).trim() || 'AI Generated Storefront';
        const resolvedTitle = title ?? generated.title ?? fallbackTitle;

        const candidateDoc: PageDocument = {
          id: targetPageId,
          title: resolvedTitle,
          status: publish ? 'published' : 'draft',
          updatedAt: new Date().toISOString(),
          draftComponents: generated.components,
          publishedComponents: publish ? structuredClone(generated.components) : [],
        };

        const validatedDoc = PageDocumentSchema.safeParse(candidateDoc);
        if (!validatedDoc.success) {
          return buildToolErrorResult(
            'Generated page failed PageDocumentSchema verification before saving.',
            { issues: validatedDoc.error.issues },
          );
        }

        const savedPage = await savePage(validatedDoc.data);
        const sourceParam = savedPage.status === 'published' ? 'published' : 'draft';
        const previewUrl = `${publicOrigin}/preview/${encodeURIComponent(savedPage.id)}?source=${sourceParam}`;
        const studioUrl = `${publicOrigin}/studio/${encodeURIComponent(savedPage.id)}`;

        const summaryPayload = {
          pageId: savedPage.id,
          title: savedPage.title,
          status: savedPage.status,
          componentCount: savedPage.draftComponents.length,
          componentTypes: savedPage.draftComponents.map((component) => component.type),
          validationStatus: generated.validationStatus,
          repairAttempts: generated.repairAttempts,
          droppedCount: generated.droppedCount,
          previewUrl,
          studioUrl,
          model: generated.model,
          latencyMs: generated.latencyMs,
          ...(generated.usage ? { usage: generated.usage } : {}),
        };

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(summaryPayload, null, 2),
            },
          ],
          structuredContent: summaryPayload,
        };
      } catch (error) {
        if (isStorageError(error)) {
          return buildToolErrorResult(error.message, { code: error.code });
        }
        return buildToolErrorResult(
          error instanceof Error
            ? error.message
            : 'Unexpected error while executing generate_storefront_page',
        );
      }
    },
  );

  server.registerPrompt(
    PAGE_DESIGN_PROMPT_NAME,
    {
      title: 'Storefront Campaign Prompt',
      description:
        'Guides users to design a themed e-commerce storefront campaign page (defaulting to a Christmas brief) and invoke schema://components/registry + generate_storefront_page.',
      argsSchema: {
        campaignTheme: z
          .string()
          .trim()
          .optional()
          .describe('Optional campaign theme name, e.g. 圣诞节日活动页面'),
        targetAudience: z
          .string()
          .trim()
          .optional()
          .describe('Optional target audience profile'),
        visualStyle: z
          .string()
          .trim()
          .optional()
          .describe('Optional color palette and visual direction'),
        copyTone: z
          .string()
          .trim()
          .optional()
          .describe('Optional copywriting style and emotional tone'),
        requiredComponents: z
          .string()
          .trim()
          .optional()
          .describe('Optional list of required storefront components'),
      },
    },
    (args) => {
      const promptText = buildPageDesignPromptText(args);
      return {
        description:
          'Ready-to-run SchemaCraft storefront campaign design brief with MCP workflow guidance.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: promptText,
            },
          },
        ],
      };
    },
  );

  return server;
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: MCP_CORS_HEADERS,
  });
}

export async function GET(request: Request): Promise<Response> {
  await connection();

  const acceptHeader = request.headers.get('accept') ?? '';
  if (!acceptHeader.includes('text/event-stream')) {
    const publicOrigin = resolvePublicOrigin(request);
    return Response.json(
      {
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
        protocol: 'model-context-protocol',
        transport: 'streamable-http',
        endpoint: `${publicOrigin}/api/mcp`,
        resources: [REGISTRY_RESOURCE_URI],
        prompts: [PAGE_DESIGN_PROMPT_NAME],
        tools: ['generate_storefront_page'],
      },
      { headers: MCP_CORS_HEADERS },
    );
  }

  const publicOrigin = resolvePublicOrigin(request);
  const server = createSchemaCraftMcpServer(publicOrigin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  await server.connect(transport);
  const response = await transport.handleRequest(request);
  if (response.status >= 400) {
    await server.close();
  }
  return withCorsHeaders(response);
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  const publicOrigin = resolvePublicOrigin(request);
  const normalizedRequest = await normalizeMcpPostRequest(request);
  const server = createSchemaCraftMcpServer(publicOrigin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(normalizedRequest);
    return withCorsHeaders(response);
  } finally {
    await server.close();
  }
}

export async function DELETE(request: Request): Promise<Response> {
  await connection();

  const publicOrigin = resolvePublicOrigin(request);
  const server = createSchemaCraftMcpServer(publicOrigin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCorsHeaders(response);
  } finally {
    await server.close();
  }
}
