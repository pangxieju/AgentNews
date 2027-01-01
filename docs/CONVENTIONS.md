# 工程约定（CONVENTIONS）

> `AGENTS.md` 只指路，细节都在这里。改代码前按需查阅本页；架构与评分口径见 `docs/TECH.md`。

## 技术栈与运行环境

- Node.js 24，pnpm 10.4.0（`packageManager` 已锁定）
- TypeScript strict（开启 `noUncheckedIndexedAccess`）
- 前端：Astro 5 静态输出 + Preact islands；样式以 `packages/web/src/layouts/Base.astro` 的全局 CSS 变量和基础类为主
- 校验：Zod；测试：Vitest；Lint：Biome（只开 linter，未开 formatter）
- 托管：Cloudflare Pages；CI / 定时任务：GitHub Actions
- 无数据库：`data/` 下的 JSON / JSONL 文件就是数据层，git 即审计日志

环境变量优先级：系统环境变量 > `.env.local` > `.env`。`.env` / `.env.local` 已在 `.gitignore`，不要提交或打印其中的 token。`GITHUB_TOKEN` 缺失时采集会降级到 ungh，contributors / release 会拿不到，不能算完整采集。

## 常用命令

```bash
pnpm install
pnpm verify            # 全套并行 + 增量缓存（validate/typecheck/lint/test/check/build）
pnpm verify:fast       # 同上但不跑 build
pnpm validate          # 校验 agents.yaml（不联网）
pnpm test              # core + pipeline 单测
pnpm typecheck         # 全部 workspace tsc（含 Pages Functions）
pnpm check             # astro check（.astro 模板 / 类型）
pnpm lint              # biome check
pnpm build             # 构建静态站 → packages/web/dist
pnpm collect           # 每日采集 + 打分（需要 GITHUB_TOKEN）
```

按模块刷新 / 维护：

```bash
pnpm hardware:refresh  # Vast.ai / RunPod GPU 云租赁价格 → data/hardware/YYYY-MM-DD.json
pnpm news:refresh      # 每日新闻 → data/news/latest.json
pnpm media:refresh     # 播客 / 视频 → data/media/
pnpm sync:history      # 从远端补齐缺失的历史日文件（只补缺、不覆盖）
pnpm rescore           # 用当前算法重算历史分数（幂等）
pnpm merge:yaml        # 给新收录但未采集的条目补 L3 行
pnpm icons:audit       # 图标体检（不阻断）
pnpm models:icons      # 补齐模型厂商图标
pnpm discover          # 候选发现
pnpm submissions       # 导入收录申请
pnpm collect:external  # 外部公开评测
pnpm bench             # 接入 / 导入 bench 评测
pnpm stats             # 第一方统计查询（Cloudflare D1）
```

本地预览：

```bash
pnpm --filter @agentnews/web dev
```

## 目录地图

```text
agents.yaml                 唯一人工维护的 agent 收录入口
watchlist.yaml              未收录候选
data/                       每日采集产物（JSON / JSONL）
  snapshots/YYYY-MM-DD.jsonl  原始指标
  scores/YYYY-MM-DD.json      评分结果
  history/YYYY-MM-DD.json     安装历史回填
  events/YYYY-MM-DD.jsonl     事件流
  security/YYYY-MM-DD.json    OSV 安全公告
  usage/YYYY-MM-DD.json       OpenRouter 用量
  models/YYYY-MM-DD.json      OpenRouter 模型用量
  prompts/YYYY-MM-DD.json     Phistory 提示词元数据
  hardware/YYYY-MM-DD.json    AI 硬件云租赁行情
  bench/{latest.json,history/} Bench 聚合与日快照
  archive/{label}.json        周 / 月冻结归档
  news/latest.json            每日新闻
  media/{podcasts,videos}.json 媒体流
  deploy/YYYY-MM-DD.json      当日已部署标记
  reference/v3.json           冻结的评分参考分布
  agents-state.json           首次收录 / 状态
packages/
  core/                     纯函数打分引擎、schema、health/growth/bench，无 I/O
  pipeline/                 采集器、评分主流程、各模块 CLI
    src/run.ts              每日 collect 主入口
    src/collectors/         GitHub / npm / PyPI / 商店 / OpenRouter / Phistory / OSV
    src/hardware.ts         硬件行情采集
    src/__tests__/          pipeline 单测
  web/                      Astro 静态站
    src/views/              页面视图（接受 lang prop）
    src/pages/[...path].astro  中英文路由总分发
    src/layouts/Base.astro  布局、全局 CSS 变量、导航、搜索索引
    src/i18n/dict.ts        全站 UI 文案（zh / en）
    src/lib/data.ts         构建时读取 data/ 的 loader
    src/pages/data/*.json.ts 静态数据接口
    functions/              Cloudflare Pages Functions（订阅、统计等）
ops/                        独立 .mjs 运维脚本（新闻、媒体、统计、外链等）
docs/                       PRD / TECH / DEPLOY / BENCH-RUNBOOK 等
.github/workflows/          ci / daily / deploy / weekly
```

## 硬性约束

### 数据与口径

- `agents.yaml` 是 agent 唯一人工入口；改完必须跑 `pnpm validate`。
- 数据文件名统一用**北京时间日期**（UTC+8，`YYYY-MM-DD`）；不要用 UTC 日期代替。`data/deploy` 判重也用北京日期。
- 缺失数据用 `null` / 页面显示 `—`，**绝不伪造 0**。L3 无数据条目不能进入排名。
- 历史不足（如 1/7/30 日涨跌）时保持 `null`，由页面显示 `—`。
- 不手动修改由采集器生成的快照 / 评分文件；需要重算用 `pnpm rescore`，需要补历史用 `pnpm sync:history`。
- 改评分算法必须同步考虑 `SCORE_VERSION`、参考分布、单测和 `docs/TECH.md` 的口径说明；不要静默改变历史排名口径。
- 采集模块失败不能阻断整轮：新增每日模块要 catch 错误并保留上次快照，或在 workflow 中 `continue-on-error: true`。
- 新闻 / 媒体 / 硬件等独立模块的日更入口在 `ops/` 或 `packages/pipeline/src/*-cli.ts`，由 `.github/workflows/daily.yml` 调用。

### 前端与路由

- 新页面必须同时生成英文根路径和 `/zh/` 路径：在 `packages/web/src/pages/[...path].astro` 的 `paths`、`IS_UNKNOWN` 和渲染分支里补齐。
- 新导航项要同步 `Base.astro` 的 `NAV`、`NAV_ICONS`（索引一一对应）、`searchPages`，并在 `i18n/dict.ts` 增加 `nav.*` / `search.*` 文案；注意移动端顶栏里硬编码的图标索引。
- 页面视图统一放 `src/views/`，接收 `lang: Lang`，复用 `pathFor(lang, path)` 和 `t(lang, key)`。
- 样式优先复用 Base 的 CSS 变量和基础类（`--paper*`、`--ink*`、`--accent*`、`--rule*`、`--r*`、`--shadow-*`、`.box`、`.section`、`.table-wrap` 等）；页面级样式写在视图 `<style>` 内，保持作用域。
- 动效克制：120–280ms、`ease-out`，hover 轻抬 / 边框提亮，active 轻微下压；必须支持 `prefers-reduced-motion: reduce`、`:focus-visible` 键盘焦点和足够的文字对比度。
- 不要大面积艳色、厚重黑阴影、闪烁或剧烈位移动画；保持现有浅色 / 深色主题都可用。
- 图片要有占位 / 兜底；空状态、无数据状态要给出明确说明，而不是只放一句「暂无数据」。
- 左侧栏 `.rail`、命令面板 `.pal-dialog` 这类固定高度 / 视口高度的 flex 列，必须显式处理 `flex-shrink`：`.rail` 的所有直接子项 `flex: none`、整条侧栏滚动；弹窗则是头部 / 尾部 `flex: none` + 中部滚动。不要依赖默认的 `flex-shrink: 1`，否则窗口一矮（≈800px 笔记本）就会把搜索入口从 34px 压成 19px、把链接分组压成 0。溢出时保留可见的细滚动条（`scrollbar-width: thin` + `scrollbar-color`），不要用 `scrollbar-width: none` 藏掉。
- 按 `max-height` 写的高度压缩档要检查是否被文件后置的同权重规则覆盖（例如 `.rail-nav a` 在压缩档之后又有一次 `padding` 重定义）；压缩档选择器加父级提高特异性，并在 700 / 805 / 900 / 1080 四个高度用真实浏览器验证侧栏里每个分组高度都 > 0。
- 新增数据下载端点放 `src/pages/data/<name>.json.ts`，用 `loadXxx()` 读 `data/`，返回 `application/json; charset=utf-8`。

### TypeScript 与测试

- 代码风格：2 空格、单引号、分号；遵循现有文件风格。`pnpm lint` 只做检查，不自动格式化。
- pipeline / core 使用 NodeNext 模块解析：相对导入必须带 `.js` 后缀；web 使用 Bundler 解析。
- 纯逻辑（分位数、解析、映射、评分）优先抽成无 I/O 函数并加 Vitest 单测；网络采集不要在单测里真请求。
- 提交前至少跑：`pnpm verify`（并行跑 validate / test / typecheck / check / lint / build，按输入文件指纹增量缓存；单步用 `pnpm verify --only=test`）。
- `packages/web/dist/`、`packages/web/.astro/` 是生成产物，不要手改。

### CI / 发布

- `deploy.yml` 在 push 到 `main` 且改动涉及站点 / 流水线 / 脚本时触发：会跑 `validate`、`test`、`rescore`、`merge:yaml`、`build` 再部署。不要在部署前留下坏数据或失败测试。
- `daily.yml` 每天北京时间 01:30 由 `ops/dispatch-worker`（Cloudflare Cron）触发，兜底 cron 01:30；当天已有 `data/deploy/<date>.json` 就整体跳过，避免重复部署。
- daily 流程会把 `data/`、`agents.yaml`、`packages/web/public/icons` 变更提交回仓库；新增数据目录必须放在 `data/` 下才能被自动提交。
- 需要手动发布：正常提交并 push 到 `main` 即可；不要绕过 CI 直接改线上。缺少 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` 时部署会明确失败或告警。

## 新增一个模块的最小清单

以 Hardware 模块为例：

1. `packages/pipeline/src/<module>.ts`：纯函数 + 采集 + 写 `data/<module>/YYYY-MM-DD.json`
2. `packages/pipeline/src/<module>-cli.ts`：手动刷新入口；在 `packages/pipeline/package.json` 和根 `package.json` 加脚本
3. `.github/workflows/daily.yml`：增加独立刷新步骤（失败不阻断）
4. `packages/web/src/lib/data.ts`：类型 + `load<Module>()` / `load<Module>History()`
5. `packages/web/src/views/<Module>.astro`：中英文页面，复用 Base 变量和组件
6. `packages/web/src/pages/[...path].astro`：英文 / 中文路径、未知路径分支
7. `Base.astro` + `i18n/dict.ts`：导航、搜索索引、文案
8. `packages/web/src/pages/data/<module>.json.ts`：公开数据接口
9. `README.md` / `Data.astro`：补文档与下载入口
10. 单测 + `pnpm test` / `typecheck` / `check` / `lint` / `build`

## 常见坑

- 路由是手写分发，不是文件路由；只加 view 不加 `[...path].astro` 会 404 或空白页。
- `Base.astro` 的 `NAV` 与 `NAV_ICONS` 是按下标对应的，插入导航项要同步移动所有后续图标索引（包括移动端顶栏的硬编码索引）。
- 侧栏每加一组链接（`NAV_MORE`、jobs、forms）都会抬高 `.rail` 的固定高度占用；flex 列里的搜索框、分组必须 `flex: none`，溢出交给滚动，不能压扁。这个坑已踩过两次：矮屏压缩档被后置的 `.rail-nav a` 覆盖 → 搜索框又被压回 19px。
- 数据日期口径混用 UTC / 北京会破坏每日判重和历史对齐。
- 采集器里 `fetch` 失败不要抛到主流程；主流程里各模块写入都用 try/catch 包住，保留上一份成功数据。
- 页面展示价格 / 涨跌时，不要把缺失历史算成 0 或「持平」。
- 不要提交 `.env` / `.env.local`、`dist/`、`.astro/`、临时截图 / 调试文件。
