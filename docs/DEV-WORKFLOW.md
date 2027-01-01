# 开发流程与耗时基线

## 1. 需求 / 功能开发
1. 查 `docs/INDEX.md` → `CONVENTIONS.md`（约束、目录、常见坑）→ `TECH.md`（评分/架构）
2. 改代码：核心口径在 `packages/core/src`，采集/维护在 `packages/pipeline/src`，站点在 `packages/web/src`
3. 内循环：`pnpm verify:fast`（并行 + 增量，命中缓存约 0.01s）
4. 提交前：`pnpm verify`（含 build）
5. PR 触发 `ci.yml`：`node ops/verify.mjs --force`（全步骤并行）
6. 合并到 main 触发 `deploy.yml`：validate+test 并行 → rescore → merge:yaml → build → 部署 Cloudflare Pages

## 2. 缺陷修复
1. 复现（单测或最小脚本），定位所属包
2. 修最小面，补/改单测（`pnpm --filter @agentnews/core test -- <文件>`）
3. `pnpm verify:fast` → `pnpm verify`
4. 若改评分算法：`pnpm rescore` + 同步 `SCORE_VERSION`
5. 提交走 CI / deploy 同上

## 3. 测试与校验
| 步骤 | 命令 | 本机冷启动（实测） | 缓存命中 |
|---|---|---|---|
| 数据契约 | `pnpm validate` | 1.3s | 0.01s |
| 单测 | `pnpm test` | 4.2s | 0.01s |
| 类型检查 | `pnpm typecheck` | 4.6s | 0.01s |
| Astro 检查 | `pnpm check` | 5.6s | 0.01s |
| Lint | `pnpm lint` | 1.0s | 0.01s |
| 构建 | `pnpm build` | 19.7s | 0.01s |
| 顺序全套 | 逐条执行 | ~37s | — |
| `pnpm verify:fast` | 5 步并行 | ~9s（受最慢 check 限制） | 0.01s |
| `pnpm verify` | 6 步并行 | ~20s（受 build 限制） | 0.01s |

缓存位置 `.cache/verify/<step>.json`，key = 命令 + 输入文件 mtime/size 哈希；`--force` 忽略缓存。

## 4. 自动化工作流
- `ci.yml`：PR / push main（忽略 `data/**`），concurrency 取消旧运行，`verify --force` 全并行
- `deploy.yml`：push main 代码路径 / 手动，validate+test 并行 → rescore → merge → build → 部署；同组部署新提交会取消旧部署
- `daily.yml`：定时 / 手动。Preflight 判重 → validate/test → collect → 辅助数据 6 项并行（外部评测/图标体检/收录/新闻/媒体/硬件，均不阻断）→ rescore → merge → 提交数据 → build → 部署 → 清理统计 → 写部署标记
- `weekly.yml`：每周一开统计 issue

## 5. 已知硬下限
- 冷构建 695 页静态站约 20s，是 `verify` 与 CI 的地板；重复校验靠缓存从 37s → 0.01s（约 3700×）
- 每日采集依赖外部网络（GitHub / RSS / 云行情），耗时由上游决定
