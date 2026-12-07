# 实测能力层 · 运行手册（Bench Runbook）

> 状态：基建已就绪（引擎 + 接入 + 页面）。本文说明怎么把「我们的实测数据」跑出来并替换掉 demo。
> 相关代码：
> - 统计引擎：`packages/core/src/bench.ts`
> - 数据接入：`packages/pipeline/src/bench.ts`（`pnpm bench`）
> - 页面：`packages/web/src/views/Bench.astro`（`/bench/`）+ 详情页「实测能力」面板
> - 数据产物：`data/bench/latest.json`（当前是 demo，见 §7）

---

## 1. 目标

把「热度榜（综合分）」之外，再加一层**可复现的能力测量**：
同一个任务集、同一个模型、同样的尝试次数 → 通过率、单次通过成本、单次通过耗时，并带 95% 置信区间。

一句话：**回答「该用谁」，而不只是「谁更热」。**

---

## 2. 评测集怎么选

### 方案 A（推荐先做）：Harbor 公开数据集 `frontier-harness-eval-lite`
- 25 个真实工程任务（软件工程 / 科学 / 数据 / 系统 / ML / 安全）。
- 公开、可一键跑：`harbor run -d frontier-harness-eval/frontier-harness-eval-lite`
- 与 Arena 同题 → 数字可直接交叉校验，上线文案可写「同一套任务，我们多测 N 倍 harness，并给出置信区间」。
- 许可：公开数据集，商用前确认条款并在页面署名来源。

### 方案 B（差异化）：自建 14 题「决策集」
从 lite 的 25 题里按**区分度**（harness 间通过率极差）选 14 题，砍掉几乎不区分的题：

保留（区分度 ≥ 50pp）：`large-scale-text-editing`、`tune-mjcf`、`sqlite-with-gcov`、`pytorch-model-cli`、`chess-best-move`、`hf-model-inference`、`pypi-server`、`kv-store-grpc`、`dna-insert`、`rstan-to-pystan`、`model-extraction-relu-logits`、`video-processing`、`fix-code-vulnerability`、`code-from-image`

砍掉（区分度 ≤ 40pp）：`caffe-cifar-10`、`prove-plus-comm`、`polyglot-c-py`、`nginx-request-logging`、`sparql-university`、`constraints-scheduling`、`fix-git`、`portfolio-optimization`、`vulnerable-secret`、`sqlite-db-truncate`、`log-summary-date-ranges`

> 用 14 题：成本 −44%，排名 Spearman ≈ 0.97，但**冠军会变**（ZCode → mini-SWE-agent）。
> 正因如此，我们同时给任务级视图，而不是只卖一个总冠军。

---

## 3. 覆盖范围怎么分（重要）

不是 144 个都能进同一个竞技场。按「能否被自动驱动」分三层：

| 层 | 形态 | 数量（约） | 评测方式 |
|---|---|---|---|
| A 可跑 harness | CLI 22 + IDE 插件 18 + IDE 应用 11 + 桌面 5 | **~45–56** | 任务式评测（本文 §4），与 Arena 同构 |
| B 框架 / 平台 | framework 33 + platform 9 | ~42 | 另开「Build 榜」：GAIA / τ²-bench / AppWorld，**不与 A 混榜** |
| C 其余 | browser 9 + autonomous 20 + assistant 17 | ~46 | WebArena / AssistantBench；或先只做索引，标「未实测」 |

**第一期只做 A 层**：45 个实测，就是 Arena 22 个的 2 倍。

---

## 4. 怎么跑

### 4.1 准备
- 一个模型 API Key（建议先 3 个便宜的国产模型：Kimi-K3 / GLM-5.3-Flash / DeepSeek-V4.1-Flash）。
- Harbor 运行环境（或 Runta 托管）。
- 每个 harness 固定版本号（版本漂移会让历史数据不可比）。

### 4.2 运行（示例）
```bash
# 冒烟：1 个 harness × 1 模型 × 少量任务，确认无 infra 错误
harbor run -d frontier-harness-eval-lite \
  --harness claude-code --model glm-5.3-flash --limit 3

# 全量：单个 harness 在 3 个模型上各跑一遍
for m in kimi-k3 glm-5.3-flash deepseek-v4.1-flash; do
  harbor run -d frontier-harness-eval-lite --harness claude-code --model "$m"
done
```

### 4.3 规模与预算（按公开数据实测：约 $0.24 / trial）

| 阶段 | 组合 | 试验数 | 估算成本 | 算力（64 并发） |
|---|---|---|---|---|
| v0 试点 | 24 agent × 3 模型 × 15 题 × 3 次 | 3,240 | **≈ $780** | ~1.5 天 |
| v1 全量 A 层 | 45 agent × 3 模型 × 15 题 × 3 次 | 6,075 | **≈ $1,460** | ~2.5 天 |
| v2 扩模型 | 45 × 4 模型 × 25 题 × 3 次 | 13,500 | **≈ $3,240** | ~4 天 |

> 滚动成本：Top 20 每周重跑 + 全量每月一次，月成本约 $2–4k。

---

## 5. 产物格式（trial 级 JSONL）

**一行 = 一次尝试** 的标准格式（这是唯一契约，`pnpm bench` 直接吃）：

```json
{"task":"kv-store-grpc","agent":"claude-code","model":"glm-5.3-flash","attempt":1,"outcome":"pass","flag":0,"cost_usd":0.21,"run_seconds":1180,"input_tokens":412000,"cached_tokens":380000}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `task` | ✅ | 任务名（同一评测集内稳定） |
| `agent` | ✅ | **用我们的 slug**（如 `claude-code`、`codex-cli`、`cline`），这样详情页能自动挂上 |
| `model` | ✅ | 模型 id（同一模型跨榜可比） |
| `attempt` | ✅ | 第几次尝试（1..N） |
| `outcome` | ✅ | `pass`/`fail`/`timeout`/`infra`（也接受 `0/1/2/3`） |
| `flag` | ⭕ | `>0` 表示 reward hacking，其 `pass` 记为 fail |
| `cost_usd` | ⭕ | 该次成本（标价 × token） |
| `run_seconds` | ⭕ | 墙钟耗时（秒） |
| `input_tokens` / `cached_tokens` | ⭕ | 用于算 cache hit |

**口径规则（引擎已内置，别在数据里改）**
- `infra` 不计分；
- `timeout` 仍按判分结果计入；
- `flag>0 且 pass` → 记为 fail；
- `cost per pass = cost per task ÷ pass rate`；`cost per task` = 任务内先平均、跨任务再平均。

---

## 6. 接入命令

```bash
# 自有评测结果（JSONL 或 JSON 数组）
pnpm bench ./runs/2026-12-10/claude-code.jsonl \
  --source-name "AgentRank 自有评测" --source-url "https://agentnews.dev/bench/"

# 交叉校验：导入公开 lite 数据集
pnpm bench --from-arena-lite ./lite.json \
  --source-name "FrontierHarness Arena lite（公开）" \
  --source-url "https://arena.frontierharness.org/"

# 本地预览
pnpm --filter @agentnews/web build && pnpm --filter @agentnews/web preview
```

产物：`data/bench/latest.json`，包含 `all` + 每个模型一张榜（含任务级明细），页面与 `/data/bench.json` 自动更新。

---

## 7. 关于当前 demo 数据（务必读）

`data/bench/latest.json` **现在是导入自 FrontierHarness Arena 公开 lite 数据集的示例**，仅用于验证图表；`/bench/` 顶部有明确横幅。

- **替换**：跑完自有评测后直接 `pnpm bench <你的 JSONL>` 覆盖即可，横幅会变成「自有评测」。
- **清空（回到空态）**：`rm data/bench/latest.json` 后重新 build，页面显示「暂无实测数据，运行 pnpm bench」。
- **不要**把 demo 数据当正式榜对外发布。

---

## 8. 上线节奏

| 频率 | 动作 |
|---|---|
| 每周 | Top 20 agent 在主力模型上重跑（发现回归/进步） |
| 每月 | A 层全量重跑；更新 `generated_at` |
| 发版时 | 该 harness 触发一次重跑；详情页标注「实测于 vX.Y.Z · N 天前」 |
| 每次 | 记录：任务集版本、模型版本、harness 版本、容器规格、尝试次数 |

---

## 9. 验收标准（v0）

- [ ] 24 个 agent 有 ≥135 trials；每分数带 95% CI。
- [ ] 任一「A 比 B 强」可给出 p 值；CI 重叠的在榜单标「并列」。
- [ ] 原始 trial JSONL 可下载（`/data/bench.json` 至少含聚合；建议日后加 `/data/bench/trials.jsonl`）。
- [ ] `/bench/` 与详情页面板都渲染；demo 横幅消失（source=own）。
- [ ] 与 Arena 同题结果差异 < 1pp（若做方案 A）。

---

## 10. 风险清单

1. **半吊子实测比不测更伤信任** → 必须 raw + CI + 版本 + 日期一起给。
2. **混淆 harness 与 model** → 固定模型、分模型榜，否则会被骂「这是模型榜」。
3. **版本漂移** → 版本绑定 + 重跑 cadence。
4. **成本失控** → 高区分度任务 + 便宜模型 + 缓存 + 只重跑 Top N。
5. **许可** → 数据集与商标使用前确认；页面署名来源。
6. **slug 不一致** → 自有评测的 `agent` 必须用我们的 slug，否则详情页面板挂不上。

---

## 11. 外部公开评测采集（已接入，无需 API Key）

在自有评测之外，已接入两个公开榜的每日采集，给详情页补充「外部评测」：

| 来源 | 拿什么 | 入口 |
|---|---|---|
| Terminal-Bench 4.1 | agent × 模型的 resolution rate（含 ±95% CI）、token、成本、日期 | https://www.tbench.ai/leaderboard |
| SWE-bench Verified | agent × 模型的 % resolved、日期 | https://www.swebench.com/ |
| Aider polyglot | aider 在 225 道多语言题上的 % correct（模型维度） | https://aider.chat/docs/leaderboards/ |

```bash
pnpm collect:external     # → data/external/latest.json
```

规则：
- 每个来源对每个 agent 只取**最佳公开成绩**，保留原始名称、模型、日期和链接；
- **不跨榜合并、不改写成我们的实测**；详情页明确标「外部评测 · 跨榜单不可互比」；
- 失败不清空旧数据（写临时文件后原子替换）；
- 已接入 `daily.yml`，每日采集后随快照一起提交并部署。

名称映射在 `ops/collect-external.mjs` 的 `ALIASES`，未命中的写进 `unmatched`（当前 68 个），
按需补别名即可扩大覆盖。当前覆盖 28 个我们已收录的 agent。

> 由外部榜反推的待收录清单见 `docs/CANDIDATES.md`（`pnpm candidates:external` 生成，渠道需人工核验）。
> **候选阶段已完成**：已验证并入库 12 个产品向企业/项目；剩余 54 个为研究向提交或无官方 repo，暂不收录。
> 试过但暂不采用：GAIA（HF Space，100 条提交里没有我们收录的产品名）、WebArena（已改为 WebArena-x 落地页，无榜）、
> OSWorld（榜上多是模型/研究原型，非同口径 agent）。这三者对「产品目录」覆盖率提升很小。
