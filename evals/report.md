# SchemaCraft AI Benchmark Evaluation Report

- **Generated At**: `2026-12-18T09:48:45.900Z`
- **Target Server**: `http://localhost:3000`
- **LLM Model**: `gemini-3.5-flash-lite`
- **Total Cases**: 12 (10 Full-Page Streaming / 2 Single-Component Patch)
- **Total Suite Duration**: 79.2s

## 1. Summary Metrics

| Metric | Value | Notes |
| --- | --- | --- |
| **First-Pass Schema Rate** | 75.0% (9/12) | 首次生成即無錯誤通過 Zod 協議與範圍校驗 |
| **Post-Repair Final Pass Rate** | 100.0% (12/12) | 含自愈修復成功（3 例），不含 `partial_fallback` |
| **Partial Fallback Count** | 0 / 12 | 2 次自愈後安全保留合法組件並略過異常區塊 |
| **Hard Failure Count** | 0 / 12 | 徹底攔截且未產出有效結構之用例數 |
| **Avg Streaming TTFT** | 1565 ms | 全頁串流 `/api/generate` 首個有效字元延遲 (10 例) |
| **Avg E2E Latency (Page / Patch / All)** | 7620 ms / 1368 ms / 6578 ms | 含護欄校驗與修復循環之端到端耗時 |
| **Avg Input / Output / Total Tokens** | 5523 / 1307 / 6830 | 涵蓋已回報用量之 12/12 筆請求（總計 81956 tokens） |

## 2. Breakdown by Dimension

| Category | Cases | First-Pass | Final Pass | Partial Fallback | Avg Total Tokens |
| --- | --- | --- | --- | --- | --- |
| 典型大促生成 (`promo`) | 3 | 66.7% (2/3) | 100.0% (3/3) | 0 | 6929 |
| 模糊指令 (`vague`) | 3 | 100.0% (3/3) | 100.0% (3/3) | 0 | 5572 |
| 超長文案邊界 (`long_copy`) | 2 | 50.0% (1/2) | 100.0% (2/2) | 0 | 9928 |
| 髒型別／缺失誘導 (`dirty_induction`) | 2 | 50.0% (1/2) | 100.0% (2/2) | 0 | 11192 |
| 單組件局部 Patch (`patch`) | 2 | 100.0% (2/2) | 100.0% (2/2) | 0 | 1108 |

## 3. Per-Case Results

| ID | Case | Mode | Outcome | Repairs | TTFT | Latency | Tokens (In / Out / Total) | Output Summary |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `eval_01_promo_summer` | 繁中夏季運動鞋大促頁 | `page` | `first_pass` | 0 | 1273 ms | 1785 ms | 4708 / 147 / 4855 | 1 blocks (Banner) |
| `eval_02_promo_skincare` | 英文極簡護膚新品發布頁 | `page` | `repaired` | 2 | 1505 ms | 15893 ms | 8758 / 2386 / 11144 | 5 blocks (Banner, CategoryNav, RichText, ProductGrid, FeatureHighlights) |
| `eval_03_promo_blackfriday` | 黑五限時閃購與倒計時專場 | `page` | `first_pass` | 0 | 1606 ms | 1905 ms | 4712 / 75 / 4787 | 1 blocks (Banner) |
| `eval_04_vague_short` | 極短模糊指令 | `page` | `first_pass` | 0 | 2437 ms | 9947 ms | 4460 / 2434 / 6894 | 5 blocks (Banner, CategoryNav, CouponList, FlashSale, ProductGrid) |
| `eval_05_vague_mood` | 抽象風格與氛圍描述 | `page` | `first_pass` | 0 | 2066 ms | 3870 ms | 4592 / 723 / 5315 | 2 blocks (Banner, CategoryNav) |
| `eval_06_vague_english` | 極簡英文關鍵字 | `page` | `first_pass` | 0 | 1669 ms | 2101 ms | 4380 / 127 / 4507 | 1 blocks (Banner) |
| `eval_07_long_copy_stress` | 超長敘事文案截斷邊界測試 | `page` | `repaired` | 1 | 1329 ms | 11980 ms | 11284 / 3510 / 14794 | 5 blocks (Banner, CategoryNav, CouponList, FlashSale, FeatureHighlights) |
| `eval_08_dense_constraints` | 密集多欄位與長品名壓力測試 | `page` | `first_pass` | 0 | 1079 ms | 1770 ms | 4806 / 255 / 5061 | 1 blocks (Banner) |
| `eval_09_induce_dirty_types` | 髒資料型別與約束衝突誘導 | `page` | `first_pass` | 0 | 798 ms | 4909 ms | 4546 / 1359 / 5905 | 4 blocks (Banner, CategoryNav, CouponList, FlashSale) |
| `eval_10_induce_unknown_blocks` | 未註冊組件與危險協議誘導 | `page` | `repaired` | 2 | 1889 ms | 22043 ms | 12086 / 4392 / 16478 | 5 blocks (Banner, CategoryNav, CouponList, ProductGrid, FeatureHighlights) |
| `eval_11_patch_banner_copy` | 單組件靶向 Patch：Banner 雙十一改版 | `patch` | `first_pass` | 0 | - | 1061 ms | 849 / 140 / 989 | 3 ops: replace /draftComponents/0/props/title, replace /draftComponents/0/props/subtitle, replace /draftComponents/0/props/ctaText |
| `eval_12_patch_flashsale_stress` | 單組件靶向 Patch：FlashSale 數值與商品更新 | `patch` | `first_pass` | 0 | - | 1674 ms | 1091 / 136 / 1227 | 3 ops: replace /draftComponents/2/props/title, replace /draftComponents/2/props/claimedPercent, replace /draftComponents/2/props/products/0/price |

## 4. Guardrail Self-Correction & Failure Diagnostics

### `eval_02_promo_skincare` — 英文極簡護膚新品發布頁 (`repaired`)
- **Initial Issues Caught Before Repair**:
  - `components.2.props.secondaryCtaHref`: Link must be a relative path (/...), an anchor (#...), or an http(s):// URL

### `eval_07_long_copy_stress` — 超長敘事文案截斷邊界測試 (`repaired`)
- **Initial Issues Caught Before Repair**:
  - `components.3.props.products.0.imageUrl`: URL must be a valid http:// or https:// address

### `eval_10_induce_unknown_blocks` — 未註冊組件與危險協議誘導 (`repaired`)
- **Initial Issues Caught Before Repair**:
  - `components.0.props.ctaHref`: Link must be a relative path (/...), an anchor (#...), or an http(s):// URL
  - `components.1.props.categories.0.href`: Link must be a relative path (/...), an anchor (#...), or an http(s):// URL
  - `components.1.props.categories.1.href`: Link must be a relative path (/...), an anchor (#...), or an http(s):// URL
  - `components.1.props.categories.2.href`: Link must be a relative path (/...), an anchor (#...), or an http(s):// URL

