import { z } from 'zod';
import { formatZodIssues, type ValidationIssue } from '@/lib/patch';
import {
  GuardrailValidationStatusSchema,
  TokenUsageSchema,
} from '@/schemas/generate';
import {
  PageIdSchema,
  PageStatusSchema,
} from '@/schemas/page';
import { REGISTERED_COMPONENT_TYPES } from '@/schemas/registry';

const RegisteredComponentTypeSchema = z.enum(REGISTERED_COMPONENT_TYPES);

/**
 * ─────────────────────────────────────────────────────────────
 * Browser MCP Client Service (/api/mcp)
 * ─────────────────────────────────────────────────────────────
 * 封裝前端透過 Streamable HTTP 向 `POST /api/mcp` 發送標準 JSON-RPC 2.0 請求：
 * - 支援 `prompts/get` (`page_design`)、`resources/read` (`schema://components/registry`) 與 `tools/call` (`generate_storefront_page`)
 * - 內建 `AbortController` 超時防護與 `Zod safeParse()` 回應校驗，杜絕元件內直接 `fetch`
 */

const MCP_ENDPOINT = '/api/mcp';
const DEFAULT_MCP_RESOURCE_TIMEOUT_MS = 15_000;
const DEFAULT_MCP_TOOL_TIMEOUT_MS = 95_000;

export const MCP_REGISTRY_RESOURCE_URI = 'schema://components/registry' as const;
export const MCP_PAGE_DESIGN_PROMPT_NAME = 'page_design' as const;
export const MCP_GENERATE_TOOL_NAME = 'generate_storefront_page' as const;

export const McpGeneratePageInputSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(2, 'Prompt must be at least 2 characters')
    .max(2000, 'Prompt cannot exceed 2000 characters'),
  pageId: PageIdSchema.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  publish: z.boolean().default(false),
  overwrite: z.boolean().default(false),
});
export type McpGeneratePageInput = z.input<typeof McpGeneratePageInputSchema>;

export const McpGenerateToolSummarySchema = z.object({
  pageId: PageIdSchema,
  title: z.string().min(1),
  status: PageStatusSchema,
  componentCount: z.number().int().nonnegative(),
  componentTypes: z.array(RegisteredComponentTypeSchema),
  validationStatus: GuardrailValidationStatusSchema,
  repairAttempts: z.number().int().nonnegative(),
  droppedCount: z.number().int().nonnegative(),
  previewUrl: z.string().min(1),
  studioUrl: z.string().min(1),
  model: z.string().min(1),
  latencyMs: z.number().int().nonnegative(),
  usage: TokenUsageSchema.optional(),
});
export type McpGenerateToolSummary = z.infer<typeof McpGenerateToolSummarySchema>;

export const McpRegistryComponentBriefSchema = z.object({
  type: RegisteredComponentTypeSchema,
  displayName: z.string(),
  description: z.string(),
  category: z.string(),
  categoryLabel: z.string(),
});
export type McpRegistryComponentBrief = z.infer<typeof McpRegistryComponentBriefSchema>;

export const McpRegistryResourceSnapshotSchema = z.object({
  name: z.string(),
  version: z.string(),
  policy: z.string(),
  totalComponents: z.number().int().nonnegative(),
  components: z.array(McpRegistryComponentBriefSchema),
});
export type McpRegistryResourceSnapshot = z.infer<typeof McpRegistryResourceSnapshotSchema>;

const JsonRpcErrorObjectSchema = z.object({
  code: z.number(),
  message: z.string(),
  data: z.unknown().optional(),
});

const JsonRpcEnvelopeSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  result: z.unknown().optional(),
  error: JsonRpcErrorObjectSchema.optional(),
});

const McpToolCallResultSchema = z.object({
  isError: z.boolean().optional(),
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .optional(),
  structuredContent: z.unknown().optional(),
});

const McpToolErrorTextSchema = z.object({
  error: z.string().optional(),
  code: z.string().optional(),
});

const McpReadResourceResultSchema = z.object({
  contents: z.array(
    z.object({
      uri: z.string(),
      mimeType: z.string().optional(),
      text: z.string().optional(),
    }),
  ),
});

const McpGetPromptResultSchema = z.object({
  description: z.string().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.object({
          type: z.literal('text'),
          text: z.string(),
        }),
      }),
    )
    .min(1),
});

export type McpPromptPayload = {
  readonly name: string;
  readonly description?: string;
  readonly promptText: string;
};

export type McpClientSuccess<T> = {
  readonly ok: true;
  readonly data: T;
  readonly rawRequest: string;
  readonly rawResponse: string;
};

export type McpClientFailure = {
  readonly ok: false;
  readonly status: number;
  readonly message: string;
  readonly code?: string;
  readonly issues?: readonly ValidationIssue[];
  readonly aborted?: boolean;
  readonly rawRequest: string;
  readonly rawResponse?: string;
};

export type McpClientResult<T> = McpClientSuccess<T> | McpClientFailure;

export type McpRequestOptions = {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

let nextRpcRequestId = 1;

function allocateRpcRequestId(): number {
  const current = nextRpcRequestId;
  nextRpcRequestId += 1;
  return current;
}

async function postMcpJsonRpc(
  method: string,
  params: Record<string, unknown>,
  options: McpRequestOptions & { readonly defaultTimeoutMs: number },
): Promise<
  | { readonly ok: true; readonly result: unknown; readonly rawRequest: string; readonly rawResponse: string }
  | McpClientFailure
> {
  const rpcPayload = {
    jsonrpc: '2.0' as const,
    id: allocateRpcRequestId(),
    method,
    params,
  };
  const rawRequest = JSON.stringify(rpcPayload, null, 2);
  const timeoutMs = options.timeoutMs ?? options.defaultTimeoutMs;
  const externalSignal = options.signal;

  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      message: 'MCP request aborted',
      code: 'REQUEST_ABORTED',
      aborted: true,
      rawRequest,
    };
  }

  const controller = new AbortController();
  let timedOut = false;

  const handleExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(MCP_ENDPOINT, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(rpcPayload),
    });

    const responseText = await response.text();
    let parsedJson: unknown = null;
    try {
      parsedJson = responseText ? JSON.parse(responseText) : null;
    } catch {
      parsedJson = null;
    }

    const formattedResponse =
      parsedJson !== null ? JSON.stringify(parsedJson, null, 2) : responseText;

    const envelope = JsonRpcEnvelopeSchema.safeParse(parsedJson);
    if (!envelope.success) {
      return {
        ok: false,
        status: response.status,
        message: response.ok
          ? 'Unexpected MCP JSON-RPC response structure'
          : `MCP request failed (HTTP ${response.status})`,
        code: 'INVALID_MCP_ENVELOPE',
        rawRequest,
        rawResponse: formattedResponse,
      };
    }

    if (envelope.data.error) {
      return {
        ok: false,
        status: response.status,
        message: envelope.data.error.message,
        code: `JSONRPC_${envelope.data.error.code}`,
        rawRequest,
        rawResponse: formattedResponse,
      };
    }

    if (!response.ok || envelope.data.result === undefined) {
      return {
        ok: false,
        status: response.status,
        message: `MCP server returned HTTP ${response.status}`,
        code: 'HTTP_ERROR',
        rawRequest,
        rawResponse: formattedResponse,
      };
    }

    return {
      ok: true,
      result: envelope.data.result,
      rawRequest,
      rawResponse: formattedResponse,
    };
  } catch (error) {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        message: 'MCP request stopped by user',
        code: 'REQUEST_ABORTED',
        aborted: true,
        rawRequest,
      };
    }
    if (timedOut) {
      return {
        ok: false,
        status: 408,
        message: `MCP request timed out after ${Math.round(timeoutMs / 1000)}s`,
        code: 'REQUEST_TIMEOUT',
        rawRequest,
      };
    }
    return {
      ok: false,
      status: 0,
      message: error instanceof Error ? error.message : 'Network error calling /api/mcp',
      code: 'NETWORK_ERROR',
      rawRequest,
    };
  } finally {
    clearTimeout(timeoutHandle);
    externalSignal?.removeEventListener('abort', handleExternalAbort);
  }
}

export async function getMcpPrompt(
  promptName: string = MCP_PAGE_DESIGN_PROMPT_NAME,
  args?: Readonly<Record<string, string>>,
  options?: McpRequestOptions,
): Promise<McpClientResult<McpPromptPayload>> {
  const params: Record<string, unknown> = {
    name: promptName,
    ...(args && Object.keys(args).length > 0 ? { arguments: args } : {}),
  };

  const rpc = await postMcpJsonRpc('prompts/get', params, {
    ...options,
    defaultTimeoutMs: DEFAULT_MCP_RESOURCE_TIMEOUT_MS,
  });

  if (!rpc.ok) return rpc;

  const parsedPrompt = McpGetPromptResultSchema.safeParse(rpc.result);
  if (!parsedPrompt.success) {
    return {
      ok: false,
      status: 200,
      message: 'Invalid MCP prompts/get payload',
      code: 'INVALID_PROMPT_PAYLOAD',
      issues: formatZodIssues(parsedPrompt.error),
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  const promptText = parsedPrompt.data.messages
    .map((message) => message.content.text.trim())
    .filter((segment) => segment.length > 0)
    .join('\n\n');

  if (!promptText) {
    return {
      ok: false,
      status: 200,
      message: 'MCP prompt response did not include text content',
      code: 'EMPTY_PROMPT_CONTENT',
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  return {
    ok: true,
    data: {
      name: promptName,
      description: parsedPrompt.data.description,
      promptText,
    },
    rawRequest: rpc.rawRequest,
    rawResponse: rpc.rawResponse,
  };
}

export async function readMcpRegistryResource(
  options?: McpRequestOptions,
): Promise<McpClientResult<McpRegistryResourceSnapshot>> {
  const rpc = await postMcpJsonRpc(
    'resources/read',
    { uri: MCP_REGISTRY_RESOURCE_URI },
    { ...options, defaultTimeoutMs: DEFAULT_MCP_RESOURCE_TIMEOUT_MS },
  );

  if (!rpc.ok) return rpc;

  const parsedRead = McpReadResourceResultSchema.safeParse(rpc.result);
  if (!parsedRead.success) {
    return {
      ok: false,
      status: 200,
      message: 'Invalid MCP resources/read payload',
      code: 'INVALID_RESOURCE_PAYLOAD',
      issues: formatZodIssues(parsedRead.error),
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  const firstText = parsedRead.data.contents[0]?.text;
  if (!firstText) {
    return {
      ok: false,
      status: 200,
      message: 'MCP resource response did not include JSON text',
      code: 'EMPTY_RESOURCE_CONTENT',
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  let parsedResourceJson: unknown = null;
  try {
    parsedResourceJson = JSON.parse(firstText);
  } catch {
    parsedResourceJson = null;
  }

  const parsedSnapshot = McpRegistryResourceSnapshotSchema.safeParse(parsedResourceJson);
  if (!parsedSnapshot.success) {
    return {
      ok: false,
      status: 200,
      message: 'MCP registry resource failed Zod schema verification',
      code: 'INVALID_REGISTRY_SNAPSHOT',
      issues: formatZodIssues(parsedSnapshot.error),
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  return {
    ok: true,
    data: parsedSnapshot.data,
    rawRequest: rpc.rawRequest,
    rawResponse: rpc.rawResponse,
  };
}

export async function callMcpGeneratePageTool(
  input: McpGeneratePageInput,
  options?: McpRequestOptions,
): Promise<McpClientResult<McpGenerateToolSummary>> {
  const parsedArgs = McpGeneratePageInputSchema.safeParse(input);
  if (!parsedArgs.success) {
    const issues = formatZodIssues(parsedArgs.error);
    return {
      ok: false,
      status: 400,
      message: issues[0] ? `${issues[0].path}: ${issues[0].message}` : 'Invalid MCP tool arguments',
      code: 'INVALID_TOOL_INPUT',
      issues,
      rawRequest: JSON.stringify(input, null, 2),
    };
  }

  const rpc = await postMcpJsonRpc(
    'tools/call',
    {
      name: MCP_GENERATE_TOOL_NAME,
      arguments: {
        prompt: parsedArgs.data.prompt,
        ...(parsedArgs.data.pageId ? { pageId: parsedArgs.data.pageId } : {}),
        ...(parsedArgs.data.title ? { title: parsedArgs.data.title } : {}),
        publish: parsedArgs.data.publish,
        overwrite: parsedArgs.data.overwrite,
      },
    },
    { ...options, defaultTimeoutMs: DEFAULT_MCP_TOOL_TIMEOUT_MS },
  );

  if (!rpc.ok) return rpc;

  const toolResult = McpToolCallResultSchema.safeParse(rpc.result);
  if (!toolResult.success) {
    return {
      ok: false,
      status: 200,
      message: 'Unexpected MCP tools/call result format',
      code: 'INVALID_TOOL_RESULT',
      issues: formatZodIssues(toolResult.error),
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  const rawText = toolResult.data.content?.find((item) => typeof item.text === 'string')?.text;

  if (toolResult.data.isError) {
    let errorMessage = rawText || 'MCP tool execution failed';
    let errorCode = 'MCP_TOOL_ERROR';
    if (rawText) {
      try {
        const parsedErrorJson: unknown = JSON.parse(rawText);
        const parsedError = McpToolErrorTextSchema.safeParse(parsedErrorJson);
        if (parsedError.success) {
          errorMessage = parsedError.data.error ?? errorMessage;
          errorCode = parsedError.data.code ?? errorCode;
        }
      } catch {
        // Keep raw plain text error message when payload is not JSON
      }
    }

    return {
      ok: false,
      status: 422,
      message: errorMessage,
      code: errorCode,
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  let candidateSummary: unknown = toolResult.data.structuredContent;
  if (candidateSummary === undefined && rawText) {
    try {
      candidateSummary = JSON.parse(rawText);
    } catch {
      candidateSummary = null;
    }
  }

  const parsedSummary = McpGenerateToolSummarySchema.safeParse(candidateSummary);
  if (!parsedSummary.success) {
    return {
      ok: false,
      status: 200,
      message: 'MCP tool output failed schema validation',
      code: 'INVALID_TOOL_SUMMARY',
      issues: formatZodIssues(parsedSummary.error),
      rawRequest: rpc.rawRequest,
      rawResponse: rpc.rawResponse,
    };
  }

  return {
    ok: true,
    data: parsedSummary.data,
    rawRequest: rpc.rawRequest,
    rawResponse: rpc.rawResponse,
  };
}
