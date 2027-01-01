# AGENTS.md

## 1. 项目定位
AgentNews 是 AI Agent 排行榜与产品情报站：开源 / 闭源双榜，按 CLI / IDE 插件 / AI IDE / 桌面 / 浏览器 / 框架 / 平台 / 自主 / 助手 9 种形态分组，把 GitHub star、npm / PyPI 下载、商店安装量归一化后排名，再叠加 Bench、OpenRouter 用量、GPU 云租赁行情、提示词档案与新闻 / 播客 / 视频。
产物是中文 / English 双语 Astro 静态站，每日采集后部署 Cloudflare Pages。业务边界：agent 收录只认 `agents.yaml`（`watchlist.yaml` 是候选池）；无数据库，`data/` 下 JSON / JSONL 就是数据层，git 即审计日志；附加数据层只做展示，不参与 agent 排名。

## 2. 本地验证
```bash
pnpm verify                        # 全套并行 + 增量缓存（validate/typecheck/lint/test/check/build）
pnpm verify:fast                   # 同上但不跑 build（内循环）
pnpm verify --force --only=test    # 忽略缓存，只跑指定步骤
pnpm install                       # Node 24 + pnpm 10.4.0
pnpm validate                      # 校验 agents.yaml（不联网）
pnpm test                          # core + pipeline 单测
pnpm typecheck                     # 全 workspace tsc
pnpm check                         # astro check
pnpm lint                          # biome check
pnpm build                         # 静态站 → packages/web/dist
pnpm --filter @agentnews/web dev   # 本地预览
```
提交前 `pnpm verify` 必须绿（未改文件时命中缓存约 0.01s，改了只重跑受影响步骤）；`pnpm collect` 需要 `GITHUB_TOKEN`，改评分算法要跑 `pnpm rescore` 并同步 `SCORE_VERSION`（`packages/core/src/schema.ts`）。
单测过滤：`pnpm --filter @agentnews/core test -- <文件名>`（pipeline 同理）。

## 3. 代码地图
```text
packages/core/src/schema.ts    zod schema + SCORE_VERSION（改评分口径同步这里）
packages/core/src/score.ts     归一化 / 打分纯函数（改算法后必须 pnpm rescore）
packages/pipeline/src/         采集与维护（collectors/、validate.ts、rescore.ts、merge-yaml.ts、bench.ts）
packages/web/src/              pages/（路由分发）、views/、components/、i18n/（dict / guides / content）、layouts/Base.astro（全局 CSS 变量）
packages/web/functions/        Cloudflare Pages Functions（stats 等）
ops/                           独立运维脚本（news / media / stats / world-map）
data/                          snapshots → scores → news / media / hardware，git 即审计
```
数据流：`collect` → `data/snapshots/YYYY-MM-DD.jsonl` → 打分 → `data/scores/YYYY-MM-DD.json` → `build`。

## 4. 文档路标
先看 `docs/INDEX.md`（哪篇文档回答什么问题、哪些是历史快照）。
动手前查 `docs/CONVENTIONS.md`：技术栈、命令、目录地图、硬性约束、新增模块清单、常见坑。
按需：`docs/TECH.md`（架构、评分口径、ADR）、`docs/DEPLOY.md`（CI 与发布）、`docs/BENCH-RUNBOOK.md`（bench 接入）、`docs/ANALYTICS.md`（统计）。
`docs/PRD.md`、`COMPETITIVE-frontierharness.md`、`WEB-INTERFACE-AUDIT.md`、`GROWTH.md` 是历史快照，口径以现行代码与 `CONVENTIONS` / `TECH` 为准。
