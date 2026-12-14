# 流量统计与每日优化

第一方统计，不接第三方脚本。采集端是 `packages/web/functions/api/e.ts`，存储是 Cloudflare D1 的 `events` 表，报表是 `ops/stats.mjs`。

## 隐私口径

- 不存 IP、不存 UA、不设 cookie。
- `session` 是 `sessionStorage` 里的随机串，只用于同一标签页内去重与限流。
- 国家来自 Cloudflare 边缘的 `cf-ipcountry`。
- 搜索词只在用户从搜索结果中选中一条时记录，截断 80 字符。
- 事件保留 90 天，`node ops/stats.mjs --purge` 清理。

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
| `country` | 两位国家码 | 地域分布 |
| `session` | 匿名随机串 | 去重、人均页数、单页会话 |

## 报表

```bash
node ops/stats.mjs                  # 最近 7 天
node ops/stats.mjs --days=30        # 最近 30 天
node ops/stats.mjs --json           # 机器可读，供每日优化任务
node ops/stats.mjs --purge          # 清理 90 天前事件
```

报表包含：总览（浏览量、sessions、人均页数、单页会话、决策率、播放、搜索、订阅、前后半程趋势）、每日趋势、页面 Top、来源域名、国家、语言、设备、活动来源、搜索词、外链 Top、播放 Top，以及按当前数据生成的「今日建议」。

## 每日优化闭环

1. 每天跑一次 `node ops/stats.mjs --json`，与前一天对比。
2. 看三个数：单页会话占比、人均浏览页数、决策率。
3. 单页会话高 → 首屏增加可点入口；人均页数低 → 详情页补相关条目；决策率低 → 把对比/榜单入口提前。
4. 搜索词有稳定重复 → 补索引条目或新建聚合页。
5. 手机占比高 → 先在 390px 宽度验证首屏和站内播放。

## 私有看板

`/stats/` 是一个 Basic Auth 保护的私有页面，直接读 D1，支持 24h / 7d / 30d / 90d 和 `?format=json`。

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
