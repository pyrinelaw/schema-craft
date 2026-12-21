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
