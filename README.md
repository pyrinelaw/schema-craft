# SchemaCraft

English · [简体中文](./README.zh-CN.md)

**Build and edit e-commerce campaign pages with natural language.**

Describe what you want and let AI generate a campaign page. Then click a component and tell it what to change, for example: "Change the button text to 'Shop Now'." You can preview the page while it is being generated, see which fields changed, undo edits you don't like, and publish the approved draft as a standalone snapshot.

SchemaCraft stores a page as an ordered list of component data. The model picks components and fills in their props, Zod validates the data, and React renders it. Generated pages can be further edited in the visual Studio or the JSON editor. The model never writes HTML, CSS, or JavaScript.

[Live demo](https://schema-craft.netlify.app) · [Open the sample Studio](https://schema-craft.netlify.app/studio/summer-flash-sale) · [Watch the full demo video (MP4)](https://github.com/user-attachments/assets/73a45e46-6b7c-4b9b-b9ea-aa89834d3c1a) · [View the eval report](./evals/report.md)

![SchemaCraft Demo Preview](./docs/assets/demo-preview.webp)
*2x full walkthrough preview (auto-play WebP). [Watch the full 5-minute 1x HD video (MP4)](https://github.com/user-attachments/assets/73a45e46-6b7c-4b9b-b9ea-aa89834d3c1a).*

## Walkthrough

1. On the [page list](https://schema-craft.netlify.app), click **New Blank Page** to create your own draft and open it in Studio.
2. In full-page generation mode, send the request below and watch the canvas render validated components one by one.

   > Build a summer sale page for an outdoor gear store. Put a beach camping banner at the top, followed by a "$50 off orders over $300" coupon, four camping products, and shipping guarantees.

3. Click the **Banner** on the canvas, confirm the selected component appears above the chat box, then send "Change the button text to 'Shop Now'." Check `ctaText` in the JSON editor. Products and coupons should stay untouched.
4. Use **Undo / Redo** to compare before and after, and switch between **Mobile/Desktop** to check the layout. Click **Full-Page** to leave component edit mode.
5. **Save Draft** saves the draft. **Publish** copies the current draft into the published snapshot. You can keep editing the draft; the snapshot only changes on the next publish.

Want to see validation in action? Open the [Schema Playground](https://schema-craft.netlify.app/playground) and switch between valid data, invalid fields, and an unregistered component type to see how the broken block and its neighbors render. You can also browse field constraints and defaults in the [component registry](https://schema-craft.netlify.app/registry).

## What happens behind a one-sentence edit?

Studio picks the endpoint based on **whether a component is selected**. The two operations differ in scope, transport, and failure handling.

| | Full-page generation | Edit selected component |
| --- | --- | --- |
| Request | `POST /api/generate` | `POST /api/generate/patch` |
| Model output | Page title and the full component array | An array of RFC 6902 JSON Patch operations, wrapped in a `patch` field |
| Client receives | An NDJSON event stream that updates the preview progressively | A single JSON response after validation |
| On validation failure | Up to two repair rounds; if still failing, keep the valid components | Up to two repair rounds; if still failing, reject the patch |

### When can a full-page generation be previewed?

- The model's text can stop anywhere mid-stream, even halfway through a product name. The server accumulates the text and tries to parse it as JSON.
- Components that are fully parsed and validated are streamed to the client and previewed right away.
- Incomplete components are held back on the server until the model finishes them, and this repeats until the whole page is processed.
- Each `partial` event carries **every component currently previewable**. Three consecutive snapshots might be `[Banner]`, `[Banner, CouponList]`, `[Banner, CouponList, ProductGrid]`. The client simply replaces its preview state, which avoids merge logic at the cost of resending components already shown.
- In the end, the client renders the complete page.

```mermaid
sequenceDiagram
    participant UI as Studio
    participant API as Generate API
    participant AI as LLM
    UI->>API: Submit full-page request
    API-->>UI: start
    API->>AI: Request, component definitions, and candidate images
    loop Receive text chunks
        AI-->>API: text-delta
        API->>API: Parse, validate components, dedupe
        opt Title, valid component count, or pending type changed
            API-->>UI: partial (preview snapshot)
        end
    end
    opt Full-page validation fails, up to two rounds
        API-->>UI: repairing (current round and error paths)
        API->>AI: Previous output and validation errors
        AI-->>API: Repaired full page
    end
    alt Usable page
        API-->>UI: done (final components and validation result)
    else No usable page
        API-->>UI: error
    end
```

During repair, the model receives the exact error paths and is asked to keep what was correct and output the full page again, so components already previewed may still change. The client only treats the run as successful after it receives a valid `done` event and finishes reading the stream. If the stream ends normally without `done`, the client reports `INCOMPLETE_STREAM`.

See the [streaming generate route](./src/app/api/generate/route.ts), [client event parsing](./src/lib/generate-client.ts), and [validation and repair logic](./src/lib/ai-guardrail.ts).

### How does a component edit protect the rest of the page?

Assuming the banner is the first component in the draft, the model output for "Change the button text to 'Shop Now'" could be:

```json
{
  "patch": [
    {
      "op": "replace",
      "path": "/draftComponents/0/props/ctaText",
      "value": "Shop Now"
    }
  ]
}
```

The server checks every operation's `path`, plus `from` for `move` and `copy`. All of them must point to the target component's `props` or a field under it. Writing to `/draftComponents/1/props/title`, changing a component ID, or reading another component's props is rejected.

Once the scope check passes, the server dry-runs the patch on a temporary copy of the page and validates the whole document. When Studio applies the change, it also generates an inverse patch for undo. This protects neighboring components, but you should still check that edits inside the target component match what you intended.

See the [component patch route](./src/app/api/generate/patch/route.ts) and [patch application and inversion](./src/lib/patch.ts).

## Components, preview, and storage

```mermaid
flowchart LR
    Registry["Component registry and Zod schemas"] --> Prompt["Model prompt"]
    Registry --> Check["Page and patch validation"]
    Registry --> Catalog["Component catalog and MCP resource"]
    Studio["Studio draft"] -->|"Full-page request or selected component"| Prompt
    Prompt --> Model["LLM"]
    Model --> Check
    Check -->|"Apply result"| Studio
    Studio <-->|"postMessage"| Preview["iframe preview"]
    Studio -->|"Save / Publish"| Pages["Pages API"]
    Pages --> Redis[("Upstash Redis")]
    Client["In-app or external MCP client"] --> MCP["/api/mcp"]
    Catalog -->|"Read resource"| MCP
    MCP -->|"Generate page"| Prompt
    Check -->|"MCP tool saves page"| Redis
```

- **Component definitions** live in the [component registry](./src/schemas/registry.ts) and [per-component Zod schemas](./src/schemas/components). Built-in components: `Banner`, `CategoryNav`, `CouponList`, `FlashSale`, `CountdownTimer`, `ProductGrid`, `FeatureHighlights`, and `RichText`. TypeScript types are inferred from the schemas, and the prompt and MCP resource use the same definitions. Adding a component requires a code change and a deploy.
- **Preview isolation** uses a dedicated route inside an `iframe`, keeping storefront styles separate from Studio so mobile breakpoints follow the preview width. Parent and child windows sync the page, hover, and selection through a [message bridge](./src/lib/bridge.ts). Every block has its own render error boundary.
- **Draft and published** content are stored in `draftComponents` and `publishedComponents`. Use `/preview/[pageId]?source=draft` to view the draft and `?source=published` for the published snapshot. Both share the same [page document](./src/schemas/page.ts).

## Running locally

The repo uses Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Zod 4, and the Vercel AI SDK. See [`.nvmrc`](./.nvmrc) for the Node.js version; the package manager is Yarn Classic 1.22.22.

```bash
nvm use
yarn install --frozen-lockfile
cp -n .env.example .env.local
```

Fill in `.env.local`. An existing file is left untouched; see [`.env.example`](./.env.example) for the full list.

| Variable | Purpose |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Required for page reads/writes and the storage health check. A dedicated demo database is recommended |
| `OPENAI_API_KEY` | Required for AI generation and auto-repair |
| `OPENAI_BASE_URL`, `OPENAI_MODEL` | Optional. Defaults to `gpt-4o-mini`; other models can be specified |
| `UNSPLASH_ACCESS_KEY` | Optional. Full-page generation falls back to built-in candidate images when the key is missing or search fails |

```bash
yarn dev
```

Open [localhost:3000](http://localhost:3000) to create a page, or browse component definitions in the [local registry](http://localhost:3000/registry).

> **Demo data and deployment**　**Reset Demo Data** on the page list clears the configured page collection and writes sample data. Before deploying publicly, add access control, rate limiting, and spending caps for page writes, generation, and MCP tool calls.

## Using SchemaCraft over MCP

Click **Generate via MCP** on the page list to try the following with the in-app client. External clients can connect to the same Streamable HTTP endpoint at `/api/mcp`.

| Action | MCP method | Returns |
| --- | --- | --- |
| **Inspect MCP Resource** | `resources/read` | Component descriptions, default props, and JSON Schemas from `schema://components/registry` |
| **Call MCP Tool** | `tools/call` | `generate_storefront_page` generates and saves a page, returning preview and edit links, the component list, and the repair count |

Reading the resource and calling the tool are independent. Open the [MCP endpoint](https://schema-craft.netlify.app/api/mcp) directly in a browser to see a service summary.

### External client example

Merge the following into Zed's `settings.json`:

```json
{
  "context_servers": {
    "schema-craft": {
      "url": "https://schema-craft.netlify.app/api/mcp"
    }
  }
}
```

For local debugging, change the URL to `http://localhost:3000/api/mcp`. If your client only supports launching a local stdio process, bridge it with `npx -y mcp-remote https://schema-craft.netlify.app/api/mcp`.

Once connected, you can ask an AI assistant that supports tool calls:

> Call SchemaCraft's generate_storefront_page to create a summer camping sale page with a banner, coupons, and a product list. Save it as a draft only and don't overwrite existing pages. Return the preview and edit links.

The tool only requires `prompt`. Optional parameters are `pageId`, `title`, `publish`, and `overwrite`; the last two default to `false`. Calling the tool consumes model quota and writes to the database. See the [MCP server](./src/app/api/mcp/route.ts) and the [in-app client](./src/lib/mcp-client.ts).

## Evals and known limits

The [v0.0.1 local eval](./evals/report.md) ran [12 cases](./evals/dataset.json) with `gemini-3.5-flash-lite`: 10 full-page generations and 2 component edits. **9 passed on the first try, and the other 3 passed after auto-repair.** No case dropped components or failed outright. Repairs involved product image URLs and button link protocols.

| Scenario | First pass | Passed after repair | Avg. total tokens |
| --- | ---: | ---: | ---: |
| Typical promo | 2/3 | 3/3 | 6,929 |
| Vague instructions | 3/3 | 3/3 | 5,572 |
| Very long copy | 1/2 | 2/2 | 9,928 |
| Wrong types and protocol baiting | 1/2 | 2/2 | 11,192 |
| Component edit | 2/2 | 2/2 | 1,108 |

In this run, full-page generation averaged **7.62 s**, with the server receiving the first model text after **1.57 s** on average. Component edits averaged **1.37 s**. The two groups are different tasks and the edit group has only two samples, so treat these numbers as indicative only.

With the dev server running, run the following in another terminal. The eval calls the model for real and incurs cost; use `--out` to keep the committed report intact.

```bash
yarn typecheck
yarn lint
yarn eval --base-url http://localhost:3000 --out ./evals/report.local.md
```
