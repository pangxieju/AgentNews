# 流量统计与每日优化

第一方统计，不接第三方脚本。采集端是 `packages/web/functions/api/e.ts`，存储是 Cloudflare D1 的 `events` 表，报表是 `ops/stats.mjs`。

## 隐私口径

- 不存 IP、不存 UA、不设 cookie。
- `session` 是 `sessionStorage` 里的随机串，只用于同一标签页内去重与限流。
- `vid` 是 `localStorage` 里的随机访客串，只用于统计独立访客，不含任何设备指纹。
- 设备型号在浏览器端从 UA 归类成 `iPhone`、`Pixel 8`、`Samsung Galaxy`、`Windows` 等粗粒度名称后上报，不保存完整 UA。Chrome 简化 UA 里的 Android 型号 `K` 统一记为 `Android`；iPadOS 伪装成 Mac 时按触点数识别为 `iPad`。报表里桌面系统（Mac / Windows / Linux / ChromeOS）一律按桌面计，窄窗口不再算成移动端。
- 国家来自 Cloudflare 边缘的 `cf-ipcountry`。
- 搜索词只在用户从搜索结果中选中一条时记录，截断 80 字符。
- 停留时长只在页面可见时计时，页面隐藏、切换路由或离开时上报，单次最多记 30 分钟；滚动深度只记最大百分比。
- 事件保留 90 天，`node ops/stats.mjs --purge` 清理。
- 统计窗口按北京时间自然日对齐（含今天，共 N 天）；「环比」为往前平移 N 天、与当前窗口等长的上一周期，避免半天对全天的失真。

## 事件

| 事件 | 含义 | `agent` 字段 |
| --- | --- | --- |
| `view` | 页面浏览（每次路由一次） | — |
| `compare` | 对比器选满 ≥2 个候选 | — |
| `out` | 外链点击 | 目标条目 slug |
| `search` | 从搜索结果中选中一条 | 选中 agent 的 slug（页面为空） |
| `pick` | 首页选型器完成跳转 | — |
| `watch` | 加入技术栈（关注） | 条目 slug |
| `play` | 站内播放播客/视频 | `podcast` 或 `video:<channel>` |
| `stay` | 页面停留与滚动深度（离开/隐藏/切路由时上报） | — |
| `subscribe` | 订阅成功 | — |
| `badge` / `share` / `download` | 复制徽章 / 复制对比链接 / 下载数据 | — |

## 维度

| 列 | 取值 | 用途 |
| --- | --- | --- |
| `ts` | 毫秒时间戳 | 日趋势、保留期 |
| `path` | 页面 pathname | 入口页、内容页表现 |
| `lang` | `zh` / `en` | 中英文流量结构 |
| `ref` | 外部来源 host（不含路径） | 渠道判断：搜索、社交、直接访问 |
| `dev` | `m` / `t` / `d` | 手机 / 平板 / 桌面 |
| `utm` | `utm_source/utm_medium` | 活动投放效果 |
| `q` | 搜索词 | 用户想找什么、索引缺什么 |
| `dm` | 设备型号 / 系统（粗粒度） | 设备型号占比与环比 |
| `vid` | 匿名访客随机串（localStorage） | 独立访客、回访访客 |
| `t` | 可见停留毫秒（仅 `stay`） | 平均停留、内容吸引力 |
| `sd` | 最大滚动深度 %（仅 `stay`） | 读完率（≥75%） |
| `country` | 两位国家码 | 地域分布、世界地图点亮 |
| `session` | 匿名随机串 | 去重、人均页数、单页会话、转化漏斗 |

## 报表

```bash
node ops/stats.mjs                  # 最近 7 天
node ops/stats.mjs --days=30        # 最近 30 天
node ops/stats.mjs --json           # 机器可读，供每日优化任务
node ops/stats.mjs --purge          # 清理 90 天前事件
```

报表包含：总览（浏览量、独立访客与回访率、sessions、人均页数、平均停留、读完率、单页会话、决策率、播放、搜索、订阅、前后半程趋势及上一周期环比）、每日趋势、页面 Top（浏览/停留/读完率）、内容类型、阅读深度 Top、来源域名、国家、语言、设备与型号占比（含环比）、活动来源、搜索词、外链 Top、播放 Top，以及按当前数据生成的「今日建议」。

回访访客 = 当前窗口内访问过、且窗口开始前已有过 `view` 的 `vid`；回访率 = 回访访客 / 独立访客。首次访问发生在 90 天保留期之前的访客会被算作新访客。

## 每日优化闭环

1. 每天跑一次 `node ops/stats.mjs --json`，与前一天对比。
2. 看三个数：单页会话占比、人均浏览页数、决策率。
3. 单页会话高 → 首屏增加可点入口；人均页数低 → 详情页补相关条目；决策率低 → 把对比/榜单入口提前。
4. 搜索词有稳定重复 → 补索引条目或新建聚合页。
5. 手机占比高 → 先在 390px 宽度验证首屏和站内播放。

## 私有看板

`/stats/` 是一个 Basic Auth 保护的私有页面，直接读 D1，支持 24h / 7d / 30d / 90d 和 `?format=json`。

页面内容：

- 总览卡片（页面浏览、独立访客、回访访客 / 回访率、会话、平均停留、读完率、单页会话、决策会话、外链、播放、搜索、订阅），每张卡片带等长上一周期环比
- 每日浏览趋势、转化漏斗（浏览会话 → 决策会话 → 订阅会话）
- 世界地图（有流量的国家/地区点亮，小国/城市国家补点）+ 国家/地区排行
- 移动端 vs 电脑端占比、设备型号占比与环比（百分点，型号已做桌面 / 移动 / 平板归并）
- 24 小时访问时段（北京时间）+ 星期 × 时段热力图
- 内容类型表现（浏览 / 平均停留 / 读完率）、阅读深度 Top
- 页面 Top（浏览 / 平均停留 / 读完率）、入口页、离开页
- 来源域名、语言、UTM、搜索词、外链、站内播放

世界地图由 `node ops/build-world-map.mjs` 生成到 `packages/web/functions/stats/_world.ts`（Natural Earth 110m + ISO 国家码），只在需要重建地图时运行。

首次设置或重置密码：

```bash
node ops/set-stats-password.mjs
# 或指定用户名
node ops/set-stats-password.mjs --user=me
```

脚本把 PBKDF2 哈希写入 D1 的 `stats_auth` 表，不保存明文；自动生成的密码只打印一次。之后打开 `https://agentnews-c5h.pages.dev/stats/`，浏览器会弹出登录框。

如果更想用 Pages 环境变量，也可以设置 `STATS_USER` / `STATS_PASS`，环境变量优先于 D1 账号。

## 迁移

新维度通过幂等脚本添加：

```bash
node ops/migrate-analytics.mjs
```

脚本只做 `ALTER TABLE ... ADD COLUMN` 和补索引，可重复执行。
