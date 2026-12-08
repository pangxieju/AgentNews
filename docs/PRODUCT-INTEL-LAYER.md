# 情报层：Phistory / Artificial Analysis / OpenRouter 功能拆解与落地方案

> 版本：v0.1 · 2026-12-08  
> 范围：把三家站点的「可复用功能」映射进 AgentNews，不复制其数据资产。  
> 现状：每日 `pnpm collect` 一条链路，新增采集器跟随同一份快照与部署，不新增定时任务。

---

## 1. 三家站点各自在解决什么

### 1.1 Phistory（phistory.cc）

**定位**：coding-agent CLI 的系统提示词 / 请求 trace 的版本化档案馆。

**核心能力**

| 能力 | 说明 | 可复用性 |
|---|---|---|
| Agent × 版本 × 变体目录 | Claude Code / Codex / Pi / Kimi / OpenCode 等 15 个 harness | 高 |
| 提示词 diff | 任意两个版本并排对比，标出增删 | 中（正文版权与存储成本） |
| 中文对照 / trace | 原文 + 中文、HTTP 请求证据 | 不复制 |
| 机器可读目录 | `/captures/index.json`、`llms.txt` | 高 |
| 自动更新 | 每日抓取 | 高 |

**对 AgentNews 的价值**：现有「版本号」只说明发版，不说明**行为是否变了**。提示词版本是「agent 行为变更」的代理信号，可作为详情页证据层与事件流的新事件类型。

**落地方式（已实现）**

- 新增 `kind: phistory` 渠道，7 个已收录 agent 映射到 Phistory 的 `agent_id`；
- 每日只取元数据：最新版本、发布时间、累计版本数、快照数、变体列表、diff/trace 深链；
- **不镜像提示词正文**，正文留在原站（版权与体积都更干净）；
- 事件流新增 `prompt`：提示词版本变化单独成事件；
- 数据出口：`/data/prompts.json`。

**明确不做**：提示词正文检索、prompt 质量评分、提示词「好坏」排名。

---

### 1.2 Artificial Analysis（artificialanalysis.ai）

**定位**：独立模型 / API 供应商分析。不是榜单站，是「能力 × 成本 × 速度」的测量与解释层。

**核心能力**

| 能力 | 说明 | 对 AgentNews 的启发 |
|---|---|---|
| Intelligence Index | 多评测合成一个 0–100 指数，按 effort 变体分列 | Bench 需要「综合能力指数」，不能只有单榜 |
| Time per Task / Cost per Task | 每个任务的墙钟时间与 API 成本 | 已有 $/pass、min/pass，需强化为默认列 |
| Intelligence vs Cost 散点 | 最值得关注象限 + Pareto 线 | 直接可移植到 Bench 散点 |
| Progress over time | 前沿模型随发布时间的能力曲线 | 可做「Agent 能力前沿随时间」 |
| Coding Agent Index | 同模型跨 harness 对比、按 benchmark 拆分 | 对应我们的「模型敏感性」图，需再补按任务的分解 |
| Token usage | input / cached / output / 每任务 token | 我们已有 trial 级 token，可展示成本结构 |
| Safety / Cyber / Decision Index | 专题指数 | 不复制（我们的安全模块只聚合公告，不评级） |
| Model Recommender / Optima | 按预算/场景推荐 | 已有 HomePicker，可升级为「按预算 + 形态 + 开源」推荐 |
| Changelog + Methodology | 评测版本、变更记录 | 需要 `bench` 版本号与变更日志 |
| Data Playground / API | 数据下载 | 已有 `/data/bench.json` |

**关键判断**：**不抓取 AA 的数据**。他们明确「No publicly available API」，抓取既违反口径也不可持续。我们复用的是**信息架构与图表语言**，数据来自我们自己的 Bench 与公开评测导入。

**落地方式（已实现 / 下一步）**

- 已实现：Bench 散点增加「最值得关注的象限」与 Pareto 前沿（成本升序、通过率创新高才上前沿）；
- 已实现：Bench 保留 95% CI、$/pass、min/pass、任务热力图、跨模型敏感性；
- 下一步 P1：Bench 综合指数（多 benchmark 等权合成）+ 指数版本号 + 前沿随时间曲线；
- 下一步 P1：token 结构（input / cached / output）与 cache hit rate 的图表化；
- 下一步 P2：按预算/形态/开源闭源的推荐器，复用首页 picker 的数据。

**明确不做**：不把 AA 的模型分当作 AgentNews 的分数；不把「模型能力」混进「agent 采用度」综合分。

---

### 1.3 OpenRouter Rankings（openrouter.ai/rankings）

**定位**：按真实 token 调用量排的模型 / 应用榜。是「装了多少」之外的「真的用了多少」。

**核心能力**

| 能力 | 说明 | 我们的现状 | 落地 |
|---|---|---|---|
| 多窗口 | Today / This Week / This Month / New & Trending | 已有日/周/月，无 New & Trending | ✅ 用量页三窗口 + 变化率 |
| Top Apps | 全站应用榜，不限收录条目 | 只有 agent 自己的 month token | ✅ 新增 Top Apps 表 |
| Market share | 按 token 份额 | 无 | ✅ Top 榜内份额（明确分母） |
| Open / Closed | 开源 vs 闭源份额 | 无 | ✅ 收录 agent 的开/闭源份额 |
| Top models by task | 按任务/品类拆份额 | 无 | P1（需要分类映射） |
| Cost per session | 每次会话成本 | 无 | P1（依赖定价 + 会话定义） |
| Fastest models | 吞吐 | 无 | 不做（模型层指标） |
| Languages / Programming / Domain | 按语言、领域拆用量 | 无 | P2（OpenRouter 未给 agent 级拆分） |
| New & Trending | 周环比增速榜 | 无 | ✅ 用 N 天前同窗口快照算 |
| Benchmarks overlay | 用量 × 能力 | Bench 与用量分离 | P1（两页互链，不混分） |
| Methodology / text alternatives | 口径与无障碍文本 | 有口径页 | ✅ 用量页口径块 |

**口径纪律（必须保留）**

1. 只统计经 OpenRouter 转发的流量，BYOK / 直连不可见；
2. 份额分母是 OpenRouter 返回的 Top 榜 token 总量，**不是全站**；
3. 变化率对比「同窗口、N 天前」的快照，历史不足显示「—」；
4. 用量不进综合分（与 README 现有原则一致）。

**落地方式（已实现）**

- `collectors/openrouter.ts` 扩展：日/周/月 token、请求、名次、分类、官方 change；
- 新增 `collectors/openrouter-models.ts`：模型榜日/周/月、厂商份额、开源权重占比；
- 新增 `data/usage/YYYY-MM-DD.json`：Top Apps（前 20）、我们收录的 agent 映射、分类份额、总量（前端自动取最新一份，不重复写 latest）；
- 新增 `data/models/YYYY-MM-DD.json`：Top 模型、上下文、价格、厂商份额；
- 新增 `/usage/` 与 `/usage/models/` 两个 tab：三窗口切换、收录 agent 表、Top Apps、分类份额、开源/闭源份额、趋势图、模型榜、厂商份额、口径说明；
- 详情页用量区块升级为日/周/月 + 分类 + 趋势线；
- 数据出口：`/data/usage.json`、`/data/models.json`。

---

## 2. 产品结构变化（v0.5）

```
/                     首页：选型入口 + 今日动向（新增 prompt 事件）
/top/...              榜单（不变）
/usage/               ⭐ 新增：真实用量榜（OpenRouter）
/usage/models/        ⭐ 新增：模型用量榜（第二个 tab）
/bench/               实测榜（增强：Pareto 前沿 + 最值得关注象限 + Bench Index v1 + 前沿随时间）
/agent/{slug}/        详情页（增强：用量趋势 + 提示词档案）
/compare/             对比（不变）
/data/                数据下载（新增 usage.json / models.json / prompts.json / bench index）
/about/               口径（需补一段「用量与提示词」的边界说明）
```

导航：`总览 / 榜单 / 实测 / 用量 / 对比 / 口径`。移动端可横向滚动。

---

## 3. 数据契约

### 3.1 `data/usage/YYYY-MM-DD.json`

```jsonc
{
  "generated_at": "2026-12-08",
  "source": { "name": "OpenRouter", "url": "...", "note": "..." },
  "windows": {
    "day":   { "total_tokens": 0, "count": 200, "top": [UsageApp] },
    "week":  { ... },
    "month": { ... }
  },
  "agents": {
    "claude-code": {
      "slug": "claude-code", "name": "Claude Code", "form": "cli", "oss_bucket": "closed",
      "appId": 2627404, "appSlug": "claude-code", "title": "Claude Code",
      "categories": ["cli-agent"],
      "tokens": { "day": 0, "week": 0, "month": 0 },
      "requests": { ... }, "rank": { ... }, "share": { ... }
    }
  }
}
```

- `top` 截断到前 20（页面展示前 20）；完整 Top 200 由 OpenRouter 接口返回，不落盘以控制仓库体积。
- `share` 的分母是 `total_tokens`（Top 榜内总量），页面必须标注。

### 3.2 `data/models/YYYY-MM-DD.json`

```jsonc
{
  "generated_at": "2026-12-08",
  "source": { "name": "OpenRouter", "url": "..." },
  "windows": {
    "day": { "total_tokens": 0, "count": 601, "top": [ModelUsage] },
    "week": { ... },
    "month": { ... }
  },
  "authors": {
    "month": [{ "author": "deepseek", "name": "DeepSeek", "tokens": 0, "share": 0.44, "models": 14 }]
  }
}
```

- `ModelUsage`：rank、id、name、variantTag（batch/TEE/free）、author、tokens、requests、share、contextLength、promptPrice、completionPrice、openWeight。
- 份额分母是该窗口 OpenRouter 返回的全部模型；开源权重取供应商申报字段。

### 3.3 `data/prompts/YYYY-MM-DD.json`

```jsonc
{
  "generated_at": "2026-12-08",
  "source": { "name": "Phistory", "url": "https://phistory.cc", "licenseNote": "..." },
  "updated_at": "...",
  "agents": {
    "claude-code": {
      "phistoryId": "claude-code", "name": "Claude Code",
      "latestVersion": "2.1.337", "previousVersion": "2.1.336",
      "publishedAt": "...", "capturedAt": "...",
      "versions": 466, "snapshots": 821, "variants": ["default","sdk","code-mode"],
      "promptUrl": "...", "traceUrl": "...", "diffUrl": "...",
      "recentVersions": [{ "version": "2.1.337", "publishedAt": "...", "diffUrl": "..." }],
      "diffSummary": {
        "fromVersion": "2.1.336", "toVersion": "2.1.337",
        "addedLines": 1, "removedLines": 1, "addedChars": 70, "removedChars": 70,
        "sectionsAdded": [], "sectionsRemoved": [],
        "categories": [{ "key": "memory", "added": 40, "removed": 0 }],
        "identical": false
      }
    }
  }
}
```

- `diffSummary` 只存结构统计与关键词，**不存正文**；正文与 diff 留在 phistory.cc。

### 3.4 `data/bench/history/YYYY-MM-DD.json`

```jsonc
{
  "date": "2026-12-08",
  "version": "bench-index-v1",
  "entries": [{ "agent": "alma", "index": 82.4, "ciLow": 0.788, "ciHigh": 0.855, "rank": 3, "components": [...] }]
}
```

- `index` = 各单模型榜 pass rate 的等权平均 ×100；池化榜只补成本/时间，不参与合成。
- 指数版本变化时，前沿曲线不可跨版本比较。

### 3.5 新指标（进每日快照）

`openrouter_tokens_day/week/month`、`openrouter_requests_day/week/month`、`openrouter_rank_day/week/month`、`openrouter_category`、`prompt_version`、`prompt_version_at`、`prompt_versions`、`prompt_snapshots`。

---

## 4. 每日更新链路（不变）

```
dispatch-worker 01:00 CST / daily.yml 兜底 01:30
  → pnpm collect
      ├─ 原有采集（GitHub / npm / PyPI / 商店 / OSV / OpenRouter app）
      ├─ 新增：Phistory 元数据
      ├─ 新增：OpenRouter 全量 Top Apps + 分类
      ├─ 新增：OpenRouter 模型榜 + 厂商份额
      ├─ 新增：Phistory 结构 diff 摘要
      ├─ 新增：Bench Index 日快照
      └─ 新增：写 data/usage + data/models + data/prompts + data/bench/history
  → 打分（权重/口径不变，用量与提示词不进综合分）
  → 事件流（新增 prompt 事件）
  → 归档 / 提交 / 构建 / 部署
```

**没有新增 cron、没有新增 worker、没有新增需要手动触发的步骤。** 新增采集失败只 warn，不阻断主快照。

---

## 5. 优先级与后续

| 优先级 | 事项 | 状态 |
|---|---|---|
| P0 | OpenRouter 日/周/月 + Top Apps + 分类份额 + `/usage/` | ✅ 本期 |
| P0 | Phistory 元数据 + 详情页档案 + `prompt` 事件 | ✅ 本期 |
| P0 | Bench Pareto 前沿 + 最值得关注象限 | ✅ 本期 |
| P1 | Bench 综合指数 + 指数版本号 + 前沿随时间 | ✅ 本期 |
| P1 | Token 结构 / cache hit 图表 | ✅ Cache hit 列；Token 结构图待做 |
| P1 | OpenRouter 模型榜（模型 × 用量）与用量 × 能力互链 | ✅ 模型榜；互链待做 |
| P1 | 「按预算推荐」升级 HomePicker | 待做 |
| P2 | 按任务/语言/领域拆用量 | 待做 |
| P2 | 提示词 diff 摘要（不镜像正文） | ✅ 本期 |

---

## 6. 边界与风险

1. **AA 数据不抓**：无公开 API，抓取不可持续；只复用图表与信息架构，数据用自有 Bench。
2. **Phistory 正文不镜像**：只存元数据与深链；正文版权归原站，且体积会污染 git。
3. **OpenRouter 份额不是全站**：分母是 Top 榜内总量；页面与导出都必须写明。
4. **用量不进综合分**：口径不同源，混入会污染「可比的才排名」。
5. **提示词变化不是能力/安全评级**：只做事实呈现，不推导「变好/变坏」。
6. **所有新增数据可下载**：`/data/usage.json`、`/data/prompts.json`，保持「口径公开、数据可复现」。

---

## 7. 成功指标

| 指标 | 目标 |
|---|---|
| `/usage/` 周访问 | 上线 4 周内达到 `/bench/` 的 50% |
| 详情页「用量/提示词」区块滚动到达率 | ≥ 25% |
| 外部引用（媒体/博客） | 3 个月内 ≥ 3 次引用用量或 Bench 图 |
| 数据下载 | `usage.json` 月下载 ≥ 100 |
| 采集稳定性 | 新增采集器失败率 < 2%，且不阻断主榜 |
