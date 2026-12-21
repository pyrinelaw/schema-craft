# SchemaCraft

[English](./README.md) | 简体中文

一个结合 AI 生成与低代码约束的电商页面搭建工作台，底层基于 Zod、RFC 6902 JSON Patch 和 `iframe` 沙盒隔离实现。

和直接让大模型吐出 HTML、CSS 或模板字符串不同，SchemaCraft 把 AI 的输出限制在 8 个用 TypeScript + Zod 定义好的电商组件契约内。所有数据进库和渲染前都必须过服务端校验，再交由独立的 React 组件渲染。

## 核心亮点

### 1. Code-as-Schema 低代码边界
- **固定组件白名单**：内置 8 个常用电商组件（`Banner`、`ProductGrid`、`CouponList`、`FlashSale`、`RichText`、`CountdownTimer`、`CategoryNav`、`FeatureHighlights`），规则代码统一放在 `src/schemas/` 随 Git 管理。
- **单一数据源**：数据校验规则、TypeScript 类型（`z.infer`）和出厂默认属性（`defaultProps`）全部来自同一份 Zod Schema，不支持网页端动态改规则或 `eval`。
- **全边界校验**：AI 返回结果、接口入参以及父子窗口 `postMessage` 通信都通过 `safeParse()` 收窄类型。

### 2. AI 整页流式生成 + 单组件 JSON Patch 增量修改
- **整页流式搭建（`/api/generate`）**：首次生成页面时流式接收模型输出，服务端边解析边校验已闭合的组件块，画布随生成进度逐块渲染，不需要等整页吐完才显示。
- **单组件局部改版（`/api/generate/patch`）**：在画布或代码区选中某个组件后，AI 只能返回标准 RFC 6902 JSON Patch（`fast-json-patch`），路径严格锁死在 `/draftComponents/<index>/props/...` 下，只改当前块的属性，不会误改或覆盖页面其他部分。
- **撤销重做与开销统计**：每次应用 Patch 都会同步生成逆向补丁支持 `Undo / Redo`，界面实时显示单次请求的 Token 消耗与耗时。

### 3. Zod 报错自愈闭环（Self-Correction）
- 当模型输出违反约束（例如把图片地址写成非法 URL，或者在链接里输出了不安全协议）时，服务端不会直接丢给前端报错，而是提取 `ZodError` 的精确字段路径和原因，自动让模型定向修复（最多 2 轮）。
- 在 12 条用例的自动化评估集（`evals/report.md`，模型 `gemini-3.5-flash-lite`）中：
  - **首次通过率**：`75.0%`（`9/12`）→ **自愈后最终通过率**：`100.0%`（`12/12`），`0` 例彻底失败
  - **整页流式首字延迟（TTFT）均值**：`1565 ms`（10 条整页用例）
  - **单组件 Patch 均值**：端到端耗时 `1368 ms`，总消耗 `1108 tokens`

### 4. `iframe` 沙盒隔离与单块容错
- **物理视图隔离**：`/preview/[pageId]` 独立在 `iframe` 中用纯 React 组件渲染，与工作台样式彻底隔开，支持在桌面端和手机端（`375px`）之间切换预览；父子窗口通过 `BridgeMessageSchema` 同步悬停和选中状态。
- **局部错误边界**：每个渲染组件外层都套了独立的 `ComponentErrorBoundary`。即使人工注入了脏数据或未注册组件名，也只会降级提示这一个区块，邻近模块和整页依然可以正常浏览。
- **草稿与发布态分离**：工作台里的所有 AI 生成和手工调整只写草稿字段（`draftComponents`），点击 **Publish** 才会同步到线上预览读取的 `publishedComponents`，持久化保存在 Upstash Redis 中。

### 5. 开发者观测面板与 MCP 协议支持
- **Component Registry（`/registry`）**：只读展示 8 个已注册组件的 Zod 字段约束和默认属性。
- **Schema Playground（`/playground`）**：内置测试沙盒，可一键切换合法数据、脏数据和未注册组件类型，直观验证 `ZodError` 路径提示和局部降级效果。
- **无状态 MCP 接口（`/api/mcp`）**：通过 Streamable HTTP 提供 `schema://components/registry` 资源和 `generate_storefront_page` 工具，支持外部 AI 客户端直接读取组件协议并生成页面。

## 页面与模块结构

| 入口 | 用途 |
| --- | --- |
| `/` | 页面列表：新建页面、进入工作台、新标签页打开预览、重置演示数据 |
| `/studio/[pageId]` | 三栏低代码工作台：AI 对话（整页流式 / 选中单块 Patch）、Mobile/Desktop `iframe` 画布、带 Undo/Redo 与 Publish 的 JSON 编辑器 |
| `/preview/[pageId]` | 独立店铺预览页（支持 `?source=draft` 查看未发布草稿） |
| `/registry` | 8 个核心组件的只读 Schema 目录 |
| `/playground` | 脏数据拦截与错误边界演示沙盒 |
| `/api/mcp` | Streamable HTTP MCP 服务端点 |

## 技术栈

- **框架与样式**：Next.js 16 (App Router, `cacheComponents`)、React 19、TypeScript (`strict`)、Tailwind CSS v4、`lucide-react`
- **Schema 与增量更新**：`zod` v4、`fast-json-patch`
- **AI 能力层**：Vercel AI SDK（`ai`、`@ai-sdk/openai`），兼容 OpenAI 与 Gemini
- **存储与协议**：`@upstash/redis`、`@modelcontextprotocol/sdk`
