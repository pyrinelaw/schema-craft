# SchemaCraft

[English](./README.md) · 简体中文

**使用自然语言搭建/修改电商活动页。**

通过自然语言描述，让 AI 生成各种活动页面，再点选组件，告诉它如何修改，例如：「把按钮文案统一改成『去抢购』」。你可以边生成边预览，查看改了哪些字段，撤销不满意的修改，最后把确认过的草稿发布为独立快照。

SchemaCraft 把页面保存为一组有顺序的组件数据。模型负责选择组件、填写属性，Zod 校验数据，React 负责渲染。生成的页面可以继续用可视化工作台或 JSON 编辑器修改，模型无需编写 HTML、CSS 或 JavaScript。

[在线体验](https://schema-craft.netlify.app) · [打开示例工作台](https://schema-craft.netlify.app/studio/summer-flash-sale) · [观看完整演示视频（MP4）](https://github.com/user-attachments/assets/73a45e46-6b7c-4b9b-b9ea-aa89834d3c1a) · [查看评测报告](./evals/report.md)

![SchemaCraft 演示预览](./docs/assets/demo-preview.webp)
*2 倍速完整流程预览（自动循环播放）。[点击观看原速 5 分钟高清演示视频（MP4）](https://github.com/user-attachments/assets/73a45e46-6b7c-4b9b-b9ea-aa89834d3c1a)。*

## 使用说明示例

1. 在[页面列表](https://schema-craft.netlify.app)点击 **New Blank Page**，创建自己的草稿并进入 Studio。
2. 在整页生成模式下发送下面的需求。观察画布如何逐步显示已通过校验的组件。

   > 为一家户外用品店搭建夏季促销页。顶部放一张海边露营横幅，接着展示满 300 减 50 的优惠券、四款露营装备和配送保障。文案用简体中文。

3. 在画布上点选 **Banner**，确认对话框上方显示选中的组件，再发送「把按钮文案改成『去抢购』」。在 JSON 编辑器中检查 `ctaText`，商品和优惠券应保持原样。
4. 用 **Undo / Redo** 对比修改前后，切换到 **Mobile/Desktop** 检查布局。点击 **Full-Page** 可退出局部修改模式。
5. **Save Draft** 保存草稿，**Publish** 将当前草稿复制为发布快照。之后可以继续编辑草稿，直到下次发布才会更新该快照。

想直接看校验效果，请打开 [Schema Playground](https://schema-craft.netlify.app/playground)，切换合法数据、错误字段和未注册的组件类型，观察出错区块与相邻区块各自的渲染结果。也可以在[组件目录](https://schema-craft.netlify.app/registry)查看字段约束和默认值。

## 一句话修改，后端做了什么？

工作台根据**是否选中组件**决定调用哪个接口。两种操作的修改范围、传输方式和失败处理各不相同。

| 对比项 | 生成整页 | 修改选中组件 |
| --- | --- | --- |
| 请求 | `POST /api/generate` | `POST /api/generate/patch` |
| 模型输出 | 页面标题和完整组件数组 | RFC 6902 JSON Patch 操作数组，包在 `patch` 字段中 |
| 前端收到 | NDJSON 事件流，逐步更新预览 | 校验完成后一次返回 JSON |
| 校验失败 | 最多修复两轮，仍失败时尝试保留有效组件 | 最多修复两轮，仍失败则拒绝应用补丁 |

### 整页生成时，什么时候可以预览？

- 模型返回文本过程中可能在任何位置截断，甚至只写完了半个商品名称。服务端会累计文本并尝试解析 JSON。
- 已经解析完成的页面组件会流式返回前端，前端即时预览。
- 未解析完成后端会先记录，等待模型返回完整的组件数据，再返回给前端，直至所有的页面数据处理完成。
- 每条 `partial` 事件携带**当前可预览的全部组件**。例如连续三次快照可能是 `[Banner]`、`[Banner, CouponList]`、`[Banner, CouponList, ProductGrid]`。前端直接替换预览状态，省去了合并逻辑，但会重复传输已出现的组件。
- 最终前端呈现所有的组件。

```mermaid
sequenceDiagram
    participant UI as Studio
    participant API as 生成接口
    participant AI as 大模型
    UI->>API: 提交整页需求
    API-->>UI: start
    API->>AI: 需求、组件定义与候选图片
    loop 接收文本片段
        AI-->>API: text-delta
        API->>API: 解析、校验组件、去重
        opt 标题、有效组件数量或待生成类型变化
            API-->>UI: partial（预览快照）
        end
    end
    opt 整页校验失败，最多两轮
        API-->>UI: repairing（当前轮次与错误路径）
        API->>AI: 上次输出与校验错误
        AI-->>API: 修复后的完整页面
    end
    alt 有可用页面
        API-->>UI: done（最终组件与校验结果）
    else 无可用页面
        API-->>UI: error
    end
```

修复时，模型会收到具体的错误路径，并被要求保留正确内容、重新输出完整页面。因此，已经预览的组件仍可能变化。客户端收到有效的 `done` 事件并读完响应流后才确认成功。若流正常结束却缺少 `done`，客户端会报告 `INCOMPLETE_STREAM`。

实现见[流式生成接口](./src/app/api/generate/route.ts)、[前端事件解析](./src/lib/generate-client.ts)与[校验和修复逻辑](./src/lib/ai-guardrail.ts)。

### 局部修改时，如何保护其他组件？

假设横幅是草稿中的第一个组件，「只把按钮文案改成『去抢购』」对应的模型输出可以是：

```json
{
  "patch": [
    {
      "op": "replace",
      "path": "/draftComponents/0/props/ctaText",
      "value": "去抢购"
    }
  ]
}
```

服务端检查每条操作的 `path`，以及 `move`、`copy` 的 `from`。它们都必须指向目标组件的 `props` 或其子字段。写入 `/draftComponents/1/props/title`、更改组件 ID 或读取其他组件的属性都会被拒绝。

通过范围检查后，服务端在临时页面中试运行补丁，再校验整个文档。工作台应用修改时生成逆向补丁，供撤销使用。这个设计保护了相邻组件，但仍需检查目标组件内的修改是否符合原意。

实现见[单组件生成接口](./src/app/api/generate/patch/route.ts)与[补丁应用和逆向操作](./src/lib/patch.ts)。

## 组件、预览与存储

```mermaid
flowchart LR
    Registry["组件注册表与 Zod Schema"] --> Prompt["模型提示词"]
    Registry --> Check["页面与补丁校验"]
    Registry --> Catalog["组件目录与 MCP 资源"]
    Studio["Studio 草稿"] -->|"整页需求或选中组件"| Prompt
    Prompt --> Model["大模型"]
    Model --> Check
    Check -->|"应用生成结果"| Studio
    Studio <-->|"postMessage"| Preview["iframe 预览"]
    Studio -->|"保存 / 发布"| Pages["页面 API"]
    Pages --> Redis[("Upstash Redis")]
    Client["站内或外部 MCP 客户端"] --> MCP["/api/mcp"]
    Catalog -->|"读取资源"| MCP
    MCP -->|"生成页面"| Prompt
    Check -->|"MCP 工具保存页面"| Redis
```

- **组件定义**集中在[组件注册表](./src/schemas/registry.ts)与[各组件的 Zod Schema](./src/schemas/components)。内置 `Banner`、`CategoryNav`、`CouponList`、`FlashSale`、`CountdownTimer`、`ProductGrid`、`FeatureHighlights` 和 `RichText`。TypeScript 类型由 Schema 推导，提示词和 MCP 资源也使用这些定义。新增组件需要修改代码并部署。
- **预览隔离**使用独立路由和 `iframe`，让店铺样式与工作台分开，移动端断点按预览窗口宽度生效。父子窗口通过[消息桥](./src/lib/bridge.ts)同步页面、悬停和选中状态。每个区块都有独立的渲染错误边界。
- **草稿与发布**分别保存在 `draftComponents` 和 `publishedComponents`。通过 `/preview/[pageId]?source=draft` 查看草稿，通过 `?source=published` 查看发布快照。两者共用同一份[页面文档](./src/schemas/page.ts)。

## 本地运行

仓库使用 Next.js 16 App Router、React 19、TypeScript、Tailwind CSS 4、Zod 4 和 Vercel AI SDK。Node.js 版本见 [`.nvmrc`](./.nvmrc)，包管理器为 Yarn Classic 1.22.22。

```bash
nvm use
yarn install --frozen-lockfile
cp -n .env.example .env.local
```

在 `.env.local` 中填写配置。已有文件会保留，变量清单见 [`.env.example`](./.env.example)。

| 环境变量 | 用途 |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN` | 页面读写和存储健康检查所需。建议使用独立的演示数据库 |
| `OPENAI_API_KEY` | AI 生成和自动修复所需 |
| `OPENAI_BASE_URL`、`OPENAI_MODEL` | 可选。默认模型为 `gpt-4o-mini`，也可以指定其他模型 |
| `UNSPLASH_ACCESS_KEY` | 可选。整页生成在缺少密钥或搜索失败时使用内置候选图片 |

```bash
yarn dev
```

打开 [localhost:3000](http://localhost:3000) 新建页面。也可以在[本地组件目录](http://localhost:3000/registry)查看组件定义。

> **演示数据与部署**　页面列表中的 **Reset Demo Data** 会清空当前配置的页面集合并写入示例数据。公开部署前，请为页面写入、生成和 MCP 工具调用配置访问控制、限流与费用上限。

## 通过 MCP 使用 SchemaCraft

在页面列表点击 **Generate via MCP**，即可用站内客户端体验以下两项能力。外部客户端也可以连接同一个 Streamable HTTP 端点 `/api/mcp`。

| 操作 | MCP 方法 | 返回内容 |
| --- | --- | --- |
| **Inspect MCP Resource** | `resources/read` | `schema://components/registry` 中的组件说明、默认属性和 JSON Schema |
| **Call MCP Tool** | `tools/call` | `generate_storefront_page` 生成并保存页面，返回预览和编辑链接、组件列表及修复次数 |

读取资源和调用工具相互独立。浏览器直接打开 [MCP 地址](https://schema-craft.netlify.app/api/mcp) 可查看服务简介。

### 外部客户端示例

在 Zed 的 `settings.json` 中合并以下配置：

```json
{
  "context_servers": {
    "schema-craft": {
      "url": "https://schema-craft.netlify.app/api/mcp"
    }
  }
}
```

本地调试时将 URL 改为 `http://localhost:3000/api/mcp`。如果客户端仅支持启动本地 stdio 进程，可用 `npx -y mcp-remote https://schema-craft.netlify.app/api/mcp` 转接。

连接后，可以向支持工具调用的 AI 助手发送：

> 请调用 SchemaCraft 的 generate_storefront_page，创建一个夏季露营促销页，包含横幅、优惠券和商品列表。只保存草稿，不覆盖已有页面。请返回预览和编辑链接。

工具只要求提供 `prompt`。可选参数有 `pageId`、`title`、`publish` 和 `overwrite`，后两项默认均为 `false`。调用工具会消耗模型额度并写入数据库。实现见 [MCP 服务端](./src/app/api/mcp/route.ts)和[站内客户端](./src/lib/mcp-client.ts)。

## 评测与已知限制

[v0.0.1 本地评测](./evals/report.md)使用 `gemini-3.5-flash-lite` 运行了 [12 条用例](./evals/dataset.json)，包括 10 次整页生成和 2 次局部修改。**9 条首次通过，另外 3 条经自动修复后通过**，本轮没有丢弃组件或完全失败的用例。修复涉及商品图片 URL 和按钮链接协议。

| 场景 | 首次通过 | 修复后通过 | 平均总 Token |
| --- | ---: | ---: | ---: |
| 典型促销 | 2/3 | 3/3 | 6,929 |
| 模糊指令 | 3/3 | 3/3 | 5,572 |
| 超长文案 | 1/2 | 2/2 | 9,928 |
| 错误类型与协议诱导 | 1/2 | 2/2 | 11,192 |
| 单组件修改 | 2/2 | 2/2 | 1,108 |

本轮整页生成平均耗时 **7.62 秒**，服务端平均在 **1.57 秒**收到首段模型文本。局部修改平均耗时 **1.37 秒**。两组任务不同，且局部修改只有两条样本，这些数字仅供参考。

在开发服务运行时，另开终端执行以下命令。评测会实际调用模型并产生费用，使用 `--out` 可以保留仓库中的原始报告。

```bash
yarn typecheck
yarn lint
yarn eval --base-url http://localhost:3000 --out ./evals/report.local.md
```
