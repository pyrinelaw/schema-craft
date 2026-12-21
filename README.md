# SchemaCraft

English | [简体中文](./README.zh-CN.md)

An AI-assisted low-code storefront builder constrained by Zod schemas, RFC 6902 JSON Patch, and `iframe` sandbox isolation.

Instead of letting an LLM generate raw HTML, CSS, or string templates, SchemaCraft restricts AI output to 8 TypeScript/Zod e-commerce components (`src/schemas/`), validates every payload on the server, and renders blocks with isolated React components.

## Highlights

### 1. Code-as-Schema Low-Code Guardrails
- **Fixed Component Registry**: 8 e-commerce blocks (`Banner`, `ProductGrid`, `CouponList`, `FlashSale`, `RichText`, `CountdownTimer`, `CategoryNav`, `FeatureHighlights`) managed in Git.
- **Single Source of Truth**: Validation rules, `z.infer` TypeScript types, and factory `defaultProps` all derive from Zod schemas. Rules cannot be modified or `eval`'d at runtime.
- **Schema Boundary**: Every AI output, API write, and `postMessage` bridge event is narrowed via `safeParse()`.

### 2. Streaming Page Build + Targeted JSON Patch
- **Full-Page Streaming (`/api/generate`)**: Streams structured blocks from the model, validating each completed block on the fly so the preview renders progressively while the page is still generating.
- **Single-Component Patch (`/api/generate/patch`)**: Selecting a block in the studio locks AI edits to that component using RFC 6902 JSON Patch (`fast-json-patch`). Only `/draftComponents/<index>/props/...` paths are accepted, leaving adjacent blocks untouched.
- **Undo / Redo & Telemetry**: Every accepted patch records inverse patches for history navigation alongside per-request token usage and latency.

### 3. Zod Self-Correction Loop
- When model output violates a schema constraint (such as unsafe `ctaHref` links or invalid image URLs), the backend extracts exact `ZodError` paths and runs up to 2 targeted repair rounds before falling back to partial valid blocks.
- Measured across a 12-case benchmark (`evals/report.md`, `gemini-3.5-flash-lite`):
  - **First-pass pass rate**: `75.0%` (`9/12`) → **Post-repair pass rate**: `100.0%` (`12/12`), `0` hard failures
  - **Average streaming TTFT**: `1565 ms` (10 full-page cases)
  - **Single-component patch avg**: `1368 ms` latency, `1108` total tokens

### 4. Sandboxed Preview & Per-Block Fault Isolation
- **Physical `iframe` Isolation**: `/preview/[pageId]` renders outside the studio shell with real Mobile (`375px`) and Desktop viewports, synced via a Zod-typed `postMessage` bridge (`BridgeMessageSchema`).
- **Component-Level Error Boundary**: Each block is wrapped in an independent `ComponentErrorBoundary`. Dirty props or unregistered component types degrade only that block instead of crashing the page.
- **Draft vs. Published Isolation**: Studio edits update `draftComponents` in Upstash Redis; the live preview only switches after an explicit **Publish** (`publishedComponents`).

### 5. Developer Hub & MCP Integration
- **Component Registry (`/registry`)**: Read-only view of all 8 component Zod contracts, fields, and `defaultProps`.
- **Schema Playground (`/playground`)**: Toggle valid payloads, malformed payloads, and unregistered component types to inspect `ZodError` diagnostics and boundary isolation live.
- **Stateless MCP Server (`/api/mcp`)**: Exposes `schema://components/registry` (Resource) and `generate_storefront_page` (Tool) over Streamable HTTP so external AI clients can inspect schemas and generate persisted pages directly.

## Workspace Overview

| Surface | Role |
| --- | --- |
| `/` | Page list: create pages, launch studio, open standalone preview, reset demo data |
| `/studio/[pageId]` | 3-column workbench: AI Copilot (Stream / Patch), Mobile/Desktop `iframe` canvas, JSON editor with Undo/Redo & Publish |
| `/preview/[pageId]` | Standalone storefront renderer (`?source=draft` supported) |
| `/registry` | Read-only Zod component catalog |
| `/playground` | Interactive dirty-data & `ErrorBoundary` test sandbox |
| `/api/mcp` | Streamable HTTP MCP endpoint |

## Core Stack

- **App & UI**: Next.js 16 (App Router, `cacheComponents`), React 19, TypeScript (`strict`), Tailwind CSS v4, `lucide-react`
- **Schema & State**: `zod` v4, `fast-json-patch`
- **AI**: Vercel AI SDK (`ai`, `@ai-sdk/openai`), compatible with OpenAI and Gemini
- **Persistence & Protocol**: `@upstash/redis`, `@modelcontextprotocol/sdk`
