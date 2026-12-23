'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  Plug,
  Sparkles,
} from 'lucide-react';
import {
  callMcpGeneratePageTool,
  getMcpPrompt,
  MCP_PAGE_DESIGN_PROMPT_NAME,
  MCP_REGISTRY_RESOURCE_URI,
  McpGeneratePageInputSchema,
  readMcpRegistryResource,
  type McpGenerateToolSummary,
  type McpPromptPayload,
  type McpRegistryResourceSnapshot,
} from '@/lib/mcp-client';
import { getPageRequest } from '@/lib/pages-client';
import { PageIdSchema, type PageDocument } from '@/schemas/page';

export type McpGenerateTabProps = {
  readonly existingPageIds: readonly string[];
  readonly onBusyChange: (busy: boolean) => void;
  readonly onClose: () => void;
  readonly onSyncedPage?: (page: PageDocument) => void;
  readonly onOpenPageStudio: (pageId: string) => void;
};

const SAMPLE_PROMPTS: ReadonlyArray<{
  readonly label: string;
  readonly prompt: string;
}> = [
  {
    label: 'Summer Sneaker Drop',
    prompt:
      'Create a summer sneaker flash sale storefront with a hero banner, category nav, countdown timer, product grid, and customer guarantees.',
  },
  {
    label: 'Minimalist Coffee Gear',
    prompt:
      'Build an editorial coffee brewing launch page featuring a hero banner, rich text brand story, promo coupons, and featured pour-over gear.',
  },
];

const VALIDATION_BADGE_STYLES: Readonly<
  Record<McpGenerateToolSummary['validationStatus'], string>
> = {
  first_pass: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  repaired: 'bg-amber-50 text-amber-800 ring-amber-200',
  partial_fallback: 'bg-rose-50 text-rose-700 ring-rose-200',
};

export function McpGenerateTab({
  existingPageIds,
  onBusyChange,
  onClose,
  onSyncedPage,
  onOpenPageStudio,
}: McpGenerateTabProps) {
  const [prompt, setPrompt] = useState<string>('');
  const [slug, setSlug] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [publish, setPublish] = useState<boolean>(false);
  const [overwrite, setOverwrite] = useState<boolean>(false);

  const [isCallingTool, setIsCallingTool] = useState<boolean>(false);
  const [toolError, setToolError] = useState<string | null>(null);
  const [toolResult, setToolResult] = useState<{
    readonly summary: McpGenerateToolSummary;
    readonly rawRequest: string;
    readonly rawResponse: string;
  } | null>(null);

  const [isReadingResource, setIsReadingResource] = useState<boolean>(false);
  const [resourceError, setResourceError] = useState<string | null>(null);
  const [resourceResult, setResourceResult] = useState<{
    readonly snapshot: McpRegistryResourceSnapshot;
    readonly rawRequest: string;
    readonly rawResponse: string;
  } | null>(null);

  const [isLoadingPrompt, setIsLoadingPrompt] = useState<boolean>(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [loadedPromptInfo, setLoadedPromptInfo] = useState<{
    readonly payload: McpPromptPayload;
    readonly rawRequest: string;
    readonly rawResponse: string;
  } | null>(null);

  const isBusy = isCallingTool || isReadingResource || isLoadingPrompt;

  const abortControllerRef = useRef<AbortController | null>(null);
  const existingIdSet = useMemo(() => new Set(existingPageIds), [existingPageIds]);

  useEffect(() => {
    onBusyChange(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const slugValidation = useMemo(() => {
    const trimmed = slug.trim();
    if (!trimmed) {
      return { valid: true as const, duplicate: false };
    }
    const parsed = PageIdSchema.safeParse(trimmed);
    if (!parsed.success) {
      return {
        valid: false as const,
        message: parsed.error.issues[0]?.message ?? 'Invalid kebab-case pageId',
        duplicate: false,
      };
    }
    return {
      valid: true as const,
      duplicate: existingIdSet.has(parsed.data),
    };
  }, [slug, existingIdSet]);

  const inputValidation = useMemo(() => {
    const trimmedSlug = slug.trim();
    const trimmedTitle = title.trim();
    return McpGeneratePageInputSchema.safeParse({
      prompt,
      pageId: trimmedSlug || undefined,
      title: trimmedTitle || undefined,
      publish,
      overwrite,
    });
  }, [prompt, slug, title, publish, overwrite]);

  const canSubmit =
    !isBusy &&
    inputValidation.success &&
    slugValidation.valid &&
    !(slugValidation.duplicate && !overwrite);

  const handleCancelOrStop = () => {
    if (isBusy) {
      abortControllerRef.current?.abort();
      return;
    }
    onClose();
  };

  const handleLoadPrompt = async () => {
    if (isBusy) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoadingPrompt(true);
    setPromptError(null);
    setToolError(null);

    const result = await getMcpPrompt(MCP_PAGE_DESIGN_PROMPT_NAME, undefined, {
      signal: controller.signal,
    });
    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setIsLoadingPrompt(false);

    if (!result.ok) {
      if (result.aborted) return;
      setPromptError(result.code ? `${result.code}: ${result.message}` : result.message);
      return;
    }

    setPrompt(result.data.promptText);
    setLoadedPromptInfo({
      payload: result.data,
      rawRequest: result.rawRequest,
      rawResponse: result.rawResponse,
    });
  };

  const handleInspectResource = async () => {
    if (isBusy) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsReadingResource(true);
    setResourceError(null);

    const result = await readMcpRegistryResource({ signal: controller.signal });
    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setIsReadingResource(false);

    if (!result.ok) {
      if (result.aborted) return;
      setResourceError(result.code ? `${result.code}: ${result.message}` : result.message);
      return;
    }

    setResourceResult({
      snapshot: result.data,
      rawRequest: result.rawRequest,
      rawResponse: result.rawResponse,
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !inputValidation.success) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsCallingTool(true);
    setToolError(null);

    const result = await callMcpGeneratePageTool(inputValidation.data, {
      signal: controller.signal,
    });

    if (!result.ok) {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsCallingTool(false);
      if (result.aborted) return;
      setToolError(result.code ? `${result.code}: ${result.message}` : result.message);
      return;
    }

    const fetchedPage = await getPageRequest(result.data.pageId, {
      signal: controller.signal,
    });
    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }
    setIsCallingTool(false);

    if (fetchedPage.ok) {
      onSyncedPage?.(fetchedPage.data.page);
    }

    setToolResult({
      summary: result.data,
      rawRequest: result.rawRequest,
      rawResponse: result.rawResponse,
    });
  };

  if (toolResult) {
    const { summary, rawRequest, rawResponse } = toolResult;
    const validationBadgeStyle = VALIDATION_BADGE_STYLES[summary.validationStatus];
    const validationLabel =
      summary.validationStatus === 'first_pass'
        ? 'Zod First Pass'
        : summary.validationStatus === 'repaired'
          ? `Self-Repaired (${summary.repairAttempts}x)`
          : 'Partial Fallback';

    return (
      <div className="space-y-4 p-6">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
              <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
              MCP Tool Completed · POST /api/mcp (200 OK)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${validationBadgeStyle}`}
              >
                {validationLabel}
              </span>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium capitalize text-zinc-700 ring-1 ring-zinc-200">
                {summary.status}
              </span>
            </div>
          </div>

          <div className="mt-3">
            <p className="text-sm font-semibold text-zinc-900">{summary.title}</p>
            <p className="mt-0.5 font-mono text-xs text-zinc-600">/{summary.pageId}</p>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {summary.componentTypes.map((type, index) => (
              <span
                key={`${type}-${index}`}
                className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-700 ring-1 ring-zinc-200"
              >
                {type}
              </span>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-emerald-200/70 pt-2.5 font-mono text-[11px] text-zinc-600">
            <span>model: {summary.model}</span>
            <span>latency: {summary.latencyMs}ms</span>
            {summary.usage ? <span>tokens: {summary.usage.totalTokens}</span> : null}
          </div>
        </div>

        <details className="group rounded-xl border border-zinc-200 bg-zinc-50">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-2.5 text-xs font-medium text-zinc-700 hover:text-zinc-950">
            <span className="inline-flex items-center gap-1.5">
              <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
              Inspect JSON-RPC Request &amp; Response
            </span>
            <span className="font-mono text-[10px] text-zinc-400">tools/call</span>
          </summary>
          <div className="space-y-2.5 border-t border-zinc-200 p-3">
            <div>
              <p className="mb-1 font-mono text-[10px] font-semibold uppercase text-zinc-500">
                Request
              </p>
              <pre className="max-h-36 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-100">
                <code>{rawRequest}</code>
              </pre>
            </div>
            <div>
              <p className="mb-1 font-mono text-[10px] font-semibold uppercase text-zinc-500">
                Response
              </p>
              <pre className="max-h-44 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[11px] leading-relaxed text-emerald-300">
                <code>{rawResponse}</code>
              </pre>
            </div>
          </div>
        </details>

        <footer className="flex flex-wrap items-center justify-between gap-2.5 border-t border-zinc-100 pt-4">
          <button
            type="button"
            onClick={() => {
              setToolResult(null);
              setToolError(null);
            }}
            className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
          >
            Generate Another
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
            >
              Close
            </button>
            <a
              href={summary.previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50"
            >
              Open Preview
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
            <button
              type="button"
              onClick={() => onOpenPageStudio(summary.pageId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800"
            >
              Open Studio
            </button>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="mcp-prompt-input"
            className="text-xs font-medium text-zinc-700"
          >
            Campaign Prompt (MCP Tool Input)
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleLoadPrompt()}
              className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100/70 disabled:opacity-50"
            >
              {isLoadingPrompt ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  Loading Prompt...
                </>
              ) : (
                <>
                  <FileText className="size-3" aria-hidden />
                  Load MCP Prompt
                </>
              )}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleInspectResource()}
              className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-50"
            >
              {isReadingResource ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  Reading Resource...
                </>
              ) : (
                <>
                  <Plug className="size-3" aria-hidden />
                  Inspect MCP Resource
                </>
              )}
            </button>
          </div>
        </div>

        <textarea
          id="mcp-prompt-input"
          rows={5}
          autoFocus
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
            setToolError(null);
            setPromptError(null);
          }}
          placeholder="Describe your storefront campaign theme, featured products, and promo sections..."
          className="mt-1.5 w-full rounded-xl border border-zinc-300 p-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
        />

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-zinc-400">Presets:</span>
          {SAMPLE_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={isBusy}
              onClick={() => {
                setPrompt(item.prompt);
                setToolError(null);
                setPromptError(null);
                setLoadedPromptInfo(null);
              }}
              className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="mcp-page-slug"
            className="block text-xs font-medium text-zinc-700"
          >
            Page ID / Slug (Optional)
          </label>
          <div className="mt-1.5 flex items-center rounded-lg border border-zinc-300 bg-zinc-50/50 focus-within:border-indigo-500 focus-within:bg-white">
            <span className="border-r border-zinc-200 px-2.5 py-2 font-mono text-xs text-zinc-400">
              /studio/
            </span>
            <input
              id="mcp-page-slug"
              type="text"
              value={slug}
              onChange={(event) => {
                setSlug(event.target.value);
                setToolError(null);
              }}
              placeholder="auto-generated"
              className="w-full bg-transparent px-2.5 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />
          </div>
          {!slugValidation.valid ? (
            <p className="mt-1 text-[11px] text-rose-600">{slugValidation.message}</p>
          ) : slugValidation.duplicate && !overwrite ? (
            <p className="mt-1 text-[11px] text-amber-700">
              Page ID already exists — enable overwrite below or pick another slug.
            </p>
          ) : null}
        </div>

        <div>
          <label
            htmlFor="mcp-page-title"
            className="block text-xs font-medium text-zinc-700"
          >
            Page Title (Optional)
          </label>
          <input
            id="mcp-page-title"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setToolError(null);
            }}
            placeholder="Auto-derived from prompt"
            className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-xs text-zinc-700">
          <input
            type="checkbox"
            checked={publish}
            onChange={(event) => setPublish(event.target.checked)}
            className="size-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>Publish immediately after Zod validation (sets status to published)</span>
        </label>

        {slugValidation.duplicate ? (
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(event) => setOverwrite(event.target.checked)}
              className="size-3.5 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
            />
            <span>Overwrite existing page matching &ldquo;{slug.trim()}&rdquo;</span>
          </label>
        ) : null}
      </div>

      {promptError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{promptError}</span>
        </div>
      ) : null}

      {loadedPromptInfo ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-950">
              MCP Prompt · {loadedPromptInfo.payload.name}
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] text-emerald-700 ring-1 ring-emerald-200">
              prompts/get · ready
            </span>
          </div>
          {loadedPromptInfo.payload.description ? (
            <p className="mt-1 text-[11px] text-emerald-900/80">
              {loadedPromptInfo.payload.description}
            </p>
          ) : null}
          <details className="mt-2">
            <summary className="cursor-pointer font-mono text-[11px] text-emerald-700 hover:underline">
              View raw JSON-RPC prompt payload
            </summary>
            <div className="mt-1.5 space-y-2">
              <pre className="max-h-28 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-200">
                <code>{loadedPromptInfo.rawRequest}</code>
              </pre>
              <pre className="max-h-40 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[10px] leading-relaxed text-emerald-200">
                <code>{loadedPromptInfo.rawResponse}</code>
              </pre>
            </div>
          </details>
        </div>
      ) : null}

      {resourceError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{resourceError}</span>
        </div>
      ) : null}

      {resourceResult ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-indigo-950">
              MCP Resource · {MCP_REGISTRY_RESOURCE_URI}
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] text-indigo-700 ring-1 ring-indigo-200">
              {resourceResult.snapshot.totalComponents} components · {resourceResult.snapshot.policy}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {resourceResult.snapshot.components.map((item) => (
              <span
                key={item.type}
                className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 ring-1 ring-zinc-200"
              >
                {item.type}
              </span>
            ))}
          </div>
          <details className="mt-2">
            <summary className="cursor-pointer font-mono text-[11px] text-indigo-700 hover:underline">
              View raw JSON-RPC resource payload
            </summary>
            <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[10px] leading-relaxed text-sky-200">
              <code>{resourceResult.rawResponse}</code>
            </pre>
          </details>
        </div>
      ) : null}

      {toolError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{toolError}</span>
        </div>
      ) : null}

      <footer className="flex items-center justify-end gap-2.5 border-t border-zinc-100 pt-4">
        <button
          type="button"
          onClick={handleCancelOrStop}
          className="rounded-lg border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50"
        >
          {isBusy ? 'Abort Request' : 'Cancel'}
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isCallingTool ? (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              Calling /api/mcp...
            </>
          ) : (
            <>
              <Sparkles className="size-3.5" aria-hidden />
              Call MCP Tool
            </>
          )}
        </button>
      </footer>
    </form>
  );
}
