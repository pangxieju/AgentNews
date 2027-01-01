# AgentNews

AI Agent 排行榜 —— 开源 / 闭源双榜，周 / 月粒度，跨生态归一化。

---

## 这个项目解决什么问题

开发者选 agent 时，信息散落在 GitHub、X、HN、各家文档。现有榜单各有盲区：

- GitHub Trending 只看当日增量
- star-history / ossinsight 只有 GitHub 存量
- npm trends 只看 npm 生态
- LMArena 只看模型能力，不看工具产品

AgentNews 的做法：

1. **按形态分组排名**（终端 / IDE 插件 / AI IDE / 桌面 / 浏览器 / 框架 / 平台 / 自主 / 助手），跨形态不比较
2. **跨生态归一化**（GitHub star + npm/PyPI 下载 + 商店安装，log 压缩 + 组内分位数）
3. **开源闭源双榜**，闭源无数据时降级为「收录区」，绝不编造名次
4. **周 / 月两条榜单时间线**（日增量仍在数据里），git 即审计日志

---

## 产品结构（v0.4）

选型是主线，榜单是证据层 —— 先回答「在哪儿用、代价是什么」，再给数据：

| 页面 | 回答的问题 |
|---|---|
| `/forms/{form}/` 形态指南 | 这个形态适合谁、要付出什么代价、看榜该看哪几个指标 |
| `/` 选型入口 | 先按形态缩小到 3–5 个，或直接搜索全部已收录 agent |
| `/compare/?a=&b=&c=` 并排对比 | 同形态内逐行比 Star / 安装量 / 活跃度 / License / 定价，自动标出每行最优 |
| `/top/{bucket}/{form}/{g}/` 榜单 | 证据层：归一化综合分与周 / 月增量，列可排序 |
| `/agent/{slug}/` 详情 | 安装命令、分发渠道、License、最近发版、安全公告、同形态替代 |

> 早期的新秀 / 活动 / 安全 / 归档频道页已下线，旧链接由 `public/_redirects` 301 到对应榜单或方法页。

设计原则：**可比的才排名**。形态之间不比总量，跨形态对比会明确标注「仅供参数参考」。

### 交互约定

- **⌘K / Ctrl K**（或不在输入框时的 `/`）打开全站搜索：agent、形态与页面统一检索，↑↓ 选择、Enter 打开
- 页面切换走客户端路由（Astro ClientRouter），悬停预取，保留滚动与主题状态
- 榜单支持**榜内即时搜索**、整行点击、钉选 toast（含「去对比」快捷入口）
- 对比页的 agent 选择器支持输入筛选、键盘上下选择；移动端钉选按钮常显
- 数据 / RSS / 徽标等文件链接绕开客户端路由，直接交给浏览器
- 详情页趋势图按可用序列独立渲染：闭源条目没有 Star 也会显示综合分走势；不足 2 个点才显示空态
- 采集前自动从远端补齐缺失的日快照 / 评分 / 用量文件（只补缺、不覆盖）；也可手动 `pnpm sync:history`
- 用量页支持日 / 周 / 月窗口；周环比缺历史时自动回退到月环比，趋势图在用量快照不足时回退到评分快照
- 模型用量榜：模型行按厂商展示图标（GitHub 组织头像，缺失时首字母色块兜底）；`pnpm models:icons` 可补齐/更新

---

## 实测能力（Bench，beta）

除了「热度 / 采用度」综合分，另有一层**可复现的能力测量**：同任务集、同模型、多次尝试，给出
通过率（含 95% 置信区间）、单次通过成本、单次通过耗时，并标明并列。

| 页面 | 说明 |
|---|---|
| `/bench/` | 质量 × 成本散点、Pareto 前沿、Bench Index v1、带 CI 的排名、任务热力图 |
| `/bench/{model}/` | 单个模型下的实测榜 |
| `/agent/{slug}/` | 详情页「实测能力 BETA」面板：Bench Index、通过率/CI、$/pass、最弱任务 |
| `/data/bench.json` | 原始聚合数据下载（含 `index`） |

```bash
pnpm bench <trials.jsonl>                 # 接入自有评测（trial 级 JSONL）
pnpm bench --from-arena-lite <lite.json>  # 导入公开 lite 数据集（交叉校验）
pnpm bench:icons                          # 同步 Arena harness logo → public/icons/bench/
```

口径、产物格式、预算与运行步骤见 **[docs/BENCH-RUNBOOK.md](docs/BENCH-RUNBOOK.md)**；
竞品与产品策略见 **[docs/COMPETITIVE-frontierharness.md](docs/COMPETITIVE-frontierharness.md)**。

> 注意：仓库内 `data/bench/latest.json` 目前是公开数据集 demo（页面有横幅），跑自有评测后覆盖即可。

---

## 真实用量（Usage，OpenRouter）

「装了多少」之外的第二层证据：经 OpenRouter 转发的 token / 请求量。日 / 周 / 月三个窗口，
带 Top Apps、分类份额、开源 / 闭源份额与环比变化。

| 页面 / 数据 | 说明 |
|---|---|
| `/usage/` | 收录 agent 的用量榜 + OpenRouter 全站 Top Apps + 分类份额 |
| `/usage/models/` | 模型用量榜：Top 模型、厂商份额、开源权重占比 |
| `/agent/{slug}/` | 详情页「用量 · OpenRouter」：日 / 周 / 月 token、请求、名次、分类、趋势 |
| `/data/usage.json` | 当日用量快照（含 Top Apps 与 agent 映射） |
| `/data/models.json` | 模型用量快照（Top 模型 + 厂商份额） |

口径：只统计经 OpenRouter 转发的请求（BYOK / 直连不可见）；份额分母是 Top 榜内总量，不是全站；
**不参与综合分**。

---

## AI 硬件行情（Hardware，每日）

AI 加速卡按 GPU·小时计的云端租赁价格与每日涨跌：主价格为 Vast.ai 可核验按需报价的中位数
（按 GPU 数归一化、过滤低可靠主机），RunPod 最低按需标价作为参照。覆盖 B300 / B200 / H200 /
H100 / A100 / MI350X / MI300X / L40S / L40 / RTX PRO 6000 / RTX 6000 Ada / A40 / RTX 5090 /
RTX 5080 / RTX 4090。

同一份 Vast.ai 报价还聚合出云主机的内存、存储与网络配置中位数（每 GPU 分摊），页面另含
人工维护的 AI 硬件参考规格目录：AI 笔记本、内存（HBM / GDDR / DDR5 / LPDDR5X）、存储
（NVMe / HDD）与 AI 芯片规格。

| 页面 / 数据 | 说明 |
|---|---|
| `/hardware/` | 价格榜、云主机配置、AI 笔记本、内存、存储、AI 芯片规格与走势 |
| `/hardware/<id>/` | 单个硬件详情：规格、价格走势与近期报价、云主机配置、相关硬件（中英文各一份） |
| `/data/hardware.json` | 最新硬件行情快照（含各型号报价、规格与云主机配置） |
| `/data/hardware-catalog.json` | 人工维护的参考规格目录（`data/hardware/catalog.json`） |

```bash
pnpm hardware:refresh   # 抓取当日行情 → data/hardware/YYYY-MM-DD.json
```

口径：云租赁价格只反映挂牌价，不含税费 / 存储 / 流量，不是硬件零售价；云主机配置为实例配置中位数，
不是内存或硬盘零售价；笔记本 / 内存 / 存储 / 芯片为参考规格，起售价为官方参考价。历史不足 1/7/30 天时
涨跌显示「—」，不伪造 0。每日由 `.github/workflows/daily.yml` 在北京时间 01:30 自动采集。

## 系统提示词档案（Phistory）

coding-agent CLI 的提示词版本索引：最新版本、发布时间、累计版本数、快照数、diff / trace 深链。
详情页还会展示**结构级 diff 摘要**（行数、小节标题、能力关键词），**只索引元数据，不镜像提示词正文**；
提示词变化不代表能力或安全评级。

| 页面 / 数据 | 说明 |
|---|---|
| `/agent/{slug}/` | 「系统提示词档案」卡片（有 Phistory 映射的条目） |
| `/data/prompts.json` | 版本索引与外部链接 |
| 事件流 | 新增 `prompt` 事件：提示词版本变化 |

功能拆解与后续路线见 **[docs/PRODUCT-INTEL-LAYER.md](docs/PRODUCT-INTEL-LAYER.md)**。

---

## 多语言（中文 / English）

- **路由**：英文在根路径（默认，`/top/open/all/month/`），中文在 `/zh/` 前缀（`/zh/top/open/all/month/`）
- **自动判断**：首次访问 `/` 时，浏览器首选中文则跳到 `/zh/`（深链不跳，避免打断分享链接）；手动切换后记住选择（`localStorage.an-lang`）
- **旧链接**：`/en/...` 通过 `public/_redirects` 301 到根路径
- **手动切换**：顶栏 `中 / EN`，切换时保留当前路径
- **SEO**：`<html lang>` 正确、`hreflang` 三组（zh-CN / en / x-default）、canonical 指向当前语言

代码结构：

```
packages/web/src/
  i18n/dict.ts        # 全站 UI 文案（服务端 + 客户端 island 共用）
  i18n/guides.ts      # 9 种形态的指南文案（中/英）
  i18n/content.ts     # 变更记录表格数据（中/英）
  views/*.astro       # 页面视图，接受 lang prop（唯一实现）
  pages/[...path].astro # 路由分发器：枚举 zh + en 全部路径
```

加一条文案：在 `i18n/dict.ts` 的 zh / en 两个对象里加同名 key，页面用 `t(lang, 'key')`。

---

## 快速开始

```bash
pnpm install          # 安装依赖
export GITHUB_TOKEN=ghp_xxx  # 配置环境变量（见下文）
pnpm validate         # 校验 agents.yaml（不联网）
pnpm test             # core + pipeline 单测
pnpm typecheck        # tsc（含 Pages Functions）
pnpm check            # astro check（.astro 模板 / JSON-LD 类型）
pnpm lint             # Biome
pnpm collect          # 采集 + 打分 → data/
pnpm sync:history     # 从远端补齐缺失的历史日文件（只补缺，不覆盖）
pnpm models:icons     # 拉取模型厂商图标到 public/icons/models（只补缺）
pnpm build            # 构建静态站点 → packages/web/dist
```

本地预览：

```bash
pnpm --filter @agentnews/web dev
```

### 关于 GITHUB_TOKEN（必须配置）

未认证 GitHub API 只有 **60 次/小时**，而每个 repo 需 3 次请求（repo + contributors + releases/latest）。当前 84 个 GitHub repo 需要 252 次 —— 不配 token 会必然降级到 ungh 通道，**contributors 和 release 永远拿不到**，综合分里 25% 的权重（活跃度 15% + 贡献者 10%）会退化。

```bash
# 1. 在仓库根目录新建 .env

# 2. 填入 token（GitHub → Settings → Developer settings → Tokens (classic) → 勾 public_repo）
GITHUB_TOKEN=ghp_xxxxxxxxxxxx

# 3. 跑起来会自动读取（Node 24 内置 process.loadEnvFile，无需 dotenv）
pnpm collect
```

`.env` / `.env.local` 已在 `.gitignore` 中排除，不会进 git。

**优先级：系统环境变量 > `.env.local` > `.env`**（两个文件都支持，`.env.local` 用于本地覆盖）。

---

## 仓库结构

```
agents.yaml                  ⭐ 唯一人工维护入口（欢迎 PR 纠错）
watchlist.yaml               未收录候选（discover --write 会剪掉已收录）
data/
  snapshots/YYYY-MM-DD.jsonl 原始指标（每日）
  scores/YYYY-MM-DD.json     评分结果（每日）
  history/YYYY-MM-DD.json    npm/PyPI 安装历史回填（审计）
  events/YYYY-MM-DD.jsonl    事件流（release / version / prompt / listed / rank_jump / newcomer）
  security/YYYY-MM-DD.json   OSV 公告汇总（不评级）
  usage/YYYY-MM-DD.json      OpenRouter 用量快照（Top Apps / 分类 / agent 映射）
  models/YYYY-MM-DD.json     OpenRouter 模型用量快照（Top 模型 / 厂商份额）
  hardware/YYYY-MM-DD.json   AI 硬件行情快照（GPU 云租赁价格 / 涨跌）
  prompts/YYYY-MM-DD.json    Phistory 提示词版本索引（元数据 + 结构 diff 摘要）
  bench/history/YYYY-MM-DD.json  Bench Index 日快照（前沿随时间）
  archive/2026-W46.json      周/月冻结归档（审计，经 /data/archive/{label}.json 暴露）
  plans.yml                  定价与约束（人工核验）
packages/
  core/                      打分引擎（纯函数，无 I/O，100% 可测）
  pipeline/                  采集器（GitHub / npm / PyPI / VS Code / JetBrains / OpenRouter / Phistory / OSV）
  web/                       Astro 静态站
docs/                        PRD / TECH / DEPLOY（随仓库走）
```

---

## 怎么加一个 agent

编辑 `agents.yaml`，然后跑 `pnpm validate`：

```yaml
- slug: my-agent            # 小写字母/数字/连字符，唯一
  name: My Agent
  vendor: Acme
  form: cli                 # cli | ide-plugin | ide-app | desktop | browser | framework | platform | autonomous | assistant
  oss_bucket: open          # open | semi | closed（按 License 判定，不按分发渠道）
  license_id: MIT
  homepage: https://example.com
  sources:
    - { kind: github, identifier: acme/my-agent, is_primary: true }
    - { kind: npm, identifier: "@acme/my-agent" }
```

**校验规则**（CI 强制）：

- `slug` 唯一
- 闭源项目不得以 GitHub 为主渠道
- 至少一个分发渠道

### 图标

图标每天自动重抓，落在 `packages/web/public/icons/`（文件名带内容哈希），清单在 `data/icons.json`。取图优先级：

1. `agents.yaml` 的 `icon:` 覆盖（人工校准，最高优先级）
2. 官网 web app manifest 里的大图标（192/512 PNG）
3. 官网 `<link rel=icon>` / `apple-touch-icon`（取最大的那个）
4. 官网 `og:image` / `twitter:image`（只接受近正方形）
5. 官网约定路径 `/apple-touch-icon.png`
6. GitHub README 里明确写着 logo 的图（开源项目的产品 logo，通常还是 SVG）
7. 第三方 logo API（icon.horse → favicone → unavatar → clearbit）
8. 官网 favicon 服务（Google s2 → DuckDuckGo）→ `/favicon.ico`
9. GitHub owner 头像（最后兜底：个人仓库会拿到维护者头像，不是产品 logo）

两条约束：**只升不降**（某天官网抽风抓到低优先级的图，不会覆盖昨天的高清图）；**来源更可信优先**（README 里的产品 logo 优于母公司 favicon）。

自动取图拿不准时用 `icon:` 覆盖，常见情形：

```yaml
- slug: pi
  homepage: https://pi.dev
  icon: https://pi.dev/logo-auto.svg   # 不写会退化到 GitHub owner 头像（维护者个人照片）
```

```bash
pnpm icons                            # 重抓全部
pnpm icons -- --only=pi,langgraph      # 只重抓指定几个（合并进清单，不动其他图标）
pnpm icons:audit                       # 体检：缺图 / 低清 / .ico / 组织头像兜底 / 多产品共用一张图
pnpm --filter @agentnews/web brand:gen # 重新生成站点自身图标（favicon / apple-touch / 192 / 512）
```

`pnpm icons:audit` 里被标 ⚠️ 的，就是在提示该加 `icon:` 覆盖了。

### 找漏掉的 agent

手写 YAML 追不上新项目，所以有一个候选发现脚本（只出清单，不自动收录 —— 人工审核优先）：

```bash
pnpm discover                    # 三路扫一遍：GitHub 搜索 + 权威清单 + watchlist
pnpm discover --only-watchlist   # 只核 watchlist（快，约 30 次请求）
pnpm discover --min-stars 500    # 放宽门槛
pnpm discover --top 80           # 报告表里只出前 80 条
pnpm discover --only-watchlist --write   # 核 watchlist 并把已收录条目从文件里剪掉
```

三路来源：

1. **GitHub 搜索 API**，14 组 topic / 关键词（`topic:ai-agent`、`"coding agent" in:name,description` 等），按 star 排序
2. **权威清单**（e2b/awesome-ai-agents、kaushikb11/awesome-llm-agents、jamesmurdza/awesome-ai-devtools、sourcegraph/awesome-code-ai）—— 补搜索 API 的盲区：很多项目既不打 topic，描述也不含关键词
3. **`watchlist.yaml`**（人手维护的种子）—— 闭源产品没有公开 repo，前两路永远看不见；这里记「知道它存在但还没收录」的条目，每次核对状态：`listed` / `pending` / `unreachable` / `archived`

三路都要过 PRD §4.4 门槛（star ≥ 1000、近 180 天有推送、未归档、非 fork），再和 `agents.yaml` 做差集（按 repo / slug / name / 包名比对），最后粗筛掉 skill 包、prompt 集、教程、RAG / 网关等非 agent 产品。

产出 `data/candidates/YYYY-MM-DD.md`（人工审核表）+ `.json`（全量，含自动排除原因）。这个目录不入库 —— 它是工作队列，不是数据。

闭源产品没有公开 repo，脚本抓不到，这部分只能靠人补（竞品页、Product Hunt、HN、商店榜单）。

---

## 打分口径

```
log 压缩 → 同形态组内分位数归一 → 缺失权重重分配 → 加权求和 → 0~100
```

**两个硬闸门（2026-11-12 起）**

- **停更闸门**：近 180 天既无提交也无发版 → `dormant`，不参与排名（也不参与组内分位计算），详情页保留并标注「已停更」。
- **安装量口径分离**：npm / PyPI 周下载与商店累计安装（VS Code / JetBrains）不是同一单位，商店口径的条目带 `store_installs` 标记；`installs_may_include_ci` 只对周下载流生效。

| 指标 | 权重 | 说明 |
|---|---|---|
| Star 总量 | 20% | 存量热度 |
| 30 日增速 | 25% | 核心信号（FLOOR=200，防小基数抖动） |
| 活跃度 | 15% | 近 90 天提交周数 + 发版频率 |
| 安装量 | 20% | npm 周下载 / PyPI 月下载 / 商店 install |
| 贡献者 | 10% | 生态健康度 |
| Fork | 5% | 噪声大，低权重 |

> 权重按「可得指标」归一：缺失的指标（如无 GitHub 的闭源条目）会把权重重分配到其余指标，所以上表比例不是硬性 100%。

**增量与增速分离**（PRD §5.5）：

- 周 / 月榜用**绝对增量**（谁在变大）
- 综合分 / 趋势榜用**相对增速 %**（谁在变快）

### 外部用量信号：OpenRouter 应用榜

除自有指标外，每个 agent 还会挂上 [OpenRouter 应用榜](https://openrouter.ai/apps) 的月 / 周 token 用量、月请求数和全球名次（`agents.yaml` 里加 `kind: openrouter`，identifier 为 app slug，无 slug 时用数字 app_id）。

- **不参与综合分**：口径与 star / 下载量不同源，混进加权会污染「可比的才排名」
- **口径限制**：只统计经 OpenRouter 转发的请求，自带 key 直连厂商的用量不计入；名次是 OpenRouter 站内总榜，不是全网份额
- 采集器：`packages/pipeline/src/collectors/openrouter.ts`（一次请求取全量榜单，进程内缓存 30 分钟）
- 展示：榜单新增可排序的 `OpenRouter tokens/mo` 列；详情页有「用量 · OpenRouter」区块

---

## 部署

**Cloudflare Pages**（推荐，免费、无限带宽）

| 配置项 | 值 |
|---|---|
| Build command | `pnpm build` |
| Build output directory | `packages/web/dist` |
| Root directory | `/` |
| Node version | 24 |

每日快照由 `.github/workflows/daily.yml` 自动采集、提交并直接部署（wrangler direct upload，不依赖 CF↔GitHub 集成）。

触发链路有两层：

1. `ops/dispatch-worker`（Cloudflare Cron Trigger，**次日北京时间 01:00**）主动调 GitHub 的 `workflow_dispatch` —— 不依赖 GitHub 自己的调度器；采集→构建→部署一次跑完，02:00 前全部完成
2. `daily.yml` 自己的一个 cron（北京 01:30）作为兜底；当天已发布过就直接退出（`data/deploy/<北京日期>.json` 标记），不会重复部署

实测 GitHub 的 `schedule` 会迟到 7 小时以上甚至不触发，所以主力是第 1 层。
所有日期（快照文件名、deployed 标记、年龄/榜单口径）统一用**北京时间**，所以凌晨 01:00（UTC 前一天 17:00）触发不会和前一天错位。详见 [`ops/dispatch-worker/README.md`](ops/dispatch-worker/README.md)。

---

## 产品原则

1. 可比的才排名，不可比的就标注
2. 榜单不可购买（无付费上榜、无竞价排名）
3. 口径公开、数据可下载、算法可复现
4. 单一指标永远可切换 —— 综合分是观点，不是事实
5. 人工审核优先于自动抓取
6. 不背书 —— 安全模块只引用官方公告，不做评级

---

## License

代码 MIT。榜单数据整理自各公开数据源，版权归原项目所有。
