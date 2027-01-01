> 状态：历史快照（2026-12-15 审查记录），非现行口径；现行约定见 `docs/INDEX.md`。

# Web Interface Guidelines 审查清单

- 审查范围：`packages/web`（layouts / views / components / pages / stats 函数）
- 依据：Vercel Web Interface Guidelines（skill 内置快照 `434b7f9`）
- 日期：2026-12-15
- 结果：**已修复 179 处；判定无需改/有风险 60 处**，合计约 240 个审查点
- 验证：`astro check` 0 errors / 0 warnings；`pnpm build` 695 页通过；functions `tsc --noEmit` 通过

> 行号为改动后行号。`FIX` = 已修改；`SKIP` = 评估后保留（附原因）。

## 全局布局 `src/layouts/Base.astro`（15 FIX / 22 SKIP）

- FIX `Base.astro:564` — `.pal-input:focus-visible{outline:none}` 无替代焦点 → 容器 `:focus-within` 内嵌强调下划线
- FIX `Base.astro:622` — `.cmp-combo-search input` 同类问题 → 容器 `:focus-within` 下划线
- FIX `Base.astro:1918` — 跳转目标 `<main id="main">` 不可聚焦 → 加 `tabindex="-1"`
- FIX `Base.astro:257` — `h1,h2,h3` 缺 `text-wrap: balance` → 已加
- FIX `Base.astro:258` — 标题/锚点无 `scroll-margin-top` → `h1..h4,[id]{scroll-margin-top:90px}`
- FIX `Base.astro:251` — 吸顶栏可能遮挡锚点 → `html{scroll-padding-top:90px}`
- FIX `Base.astro:537` — `touch-action: manipulation` 仅按钮 → 扩到 `a,button,.btn`
- FIX `Base.astro:483` — 省略号 flex 子项缺 `min-width:0` → 已加
- FIX `Base.astro:1181` — `.console-clear` 无 hover → 加 hover 色
- FIX `Base.astro:1284` — 全屏抽屉缺 `overscroll-behavior` → `contain`
- FIX `Base.astro:1818/1894/1982` — 品牌名 `AgentNews` 未标 `translate="no"` → 已加
- SKIP `Base.astro:600/1149/1178` — `outline:none` 已有容器 `:focus-within` 替代
- SKIP `Base.astro:412` — select `outline:none` 由全局 `select:focus-visible` + border 覆盖
- SKIP `Base.astro:269` — skip link 用 `:focus`（键盘可用，收紧非必要）
- SKIP `Base.astro:2399` — 菜单打开锁滚动需 JS 行为，改动有风险
- SKIP `Base.astro:550` — 进度条过渡 `width`（语义正确，reduced-motion 已覆盖）
- SKIP 其余 — viewport/theme-color/color-scheme/字体 preload/`prefers-reduced-motion`/`transition:all`(无)/空状态 均合规

## 首页与内容页（49 FIX / 3 SKIP）

### `views/Home.astro`
- FIX `:169-170,224,453` — 原始 ISO 日期注入描述/眉标/榜单提示 → `Intl.DateTimeFormat`
- FIX `:243` — 快照 `date.slice(5)` → Intl 月/日
- FIX `:255-263` — 首图 `loading="lazy"` → eager + `fetchpriority="high"`
- FIX `:268` — 视频日期 plain span + slice → `<time datetime>` + Intl
- FIX `:286-288` — 播客日期同类 → `<time>` + Intl
- FIX `:288` — `formatMinutes` 缺 `lang`（中文页显示英文 min）→ 传 `lang`
- FIX `:309` — 新闻行日期 slice → `<time>` + Intl
- FIX `:319` — `GitHub`/`npm / PyPI` 品牌词 → `translate="no"`
- FIX `:347,355` — 本周事件/区间原始日期 → Intl
- FIX `:366` — 涨跌 delta 仅靠颜色/符号 → 视觉隐藏文本 + glyph `aria-hidden`
- FIX `:419,445` — 装饰箭头 → `aria-hidden`
- FIX `:532` — 博客卡日期 slice → Intl
- FIX `:602` — 列表/卡片链接缺 `touch-action` → `manipulation`
- FIX `:603` — 数字列缺表格数字 → `tabular-nums`
- FIX `:664` — 视频/播客元信息溢出 → `min-width:0` + ellipsis

### `views/News.astro`
- FIX `:79` — 快照日期 slice + 空态 → Intl + `—`
- FIX `:105,112` — 分区/导语日期 → Intl / `<time>`
- FIX `:163` — 计数 ticker 非等宽 → `tabular-nums`
- FIX `:167,172` — tabs/导语卡缺 `touch-action` → 已加

### `views/Blog.astro`
- FIX `:84,102,129` — 三处日期 slice/ISO → Intl
- FIX `:168` — h1 缺平衡换行 → `text-wrap:balance`
- FIX `:169-170` — 计数/卡日期非等宽 → `tabular-nums`
- FIX `:171` — tabs/卡片缺 `touch-action` → 已加

### `views/BlogPost.astro`
- FIX `:79,164` — 文章/相关日期 → Intl
- FIX `:67` — 面包屑是 div → `<nav aria-label>`
- FIX `:119` — 翻页 nav 标签错误 → 文章导航
- FIX `:181` — 互动链接缺 `touch-action`
- FIX `:257` — 目录链接被吸顶栏遮挡 → `scroll-margin-top:72px`
- FIX `:189` — 相关日期非等宽 → `tabular-nums`

### `views/Podcast.astro`
- FIX `:84` — 目标标题是 span，破坏标题层级 → `<h3>`
- FIX `:121` — `aria-hidden` 误伤可读 CTA 文案 → 仅隐藏箭头
- FIX `:156-158` — h1 平衡 + 计数等宽 + 跳转 `touch-action`
- FIX `:191` — 锚点被吸顶栏遮挡 → ≤1024 `scroll-margin-top:72px`

### `views/PodcastShow.astro`
- FIX `:102` — 最新日期 slice → Intl + 兜底
- FIX `:86,135` — `←`/`↗` 被读屏念出 → 包 `aria-hidden`
- FIX `:187` — 返回链接缺 `touch-action`
- FIX `:218-219` — 相关项 flex 子项溢出 → `min-width:0` + ellipsis

### `views/Video.astro`
- FIX `:76` — 更新日期 slice → Intl + 兜底
- FIX `:113-114` — h1 平衡 + 计数等宽

- SKIP（视频页）`i.ytimg.com` 未 preconnect（属 Base head）
- SKIP（新闻）`NewsRow` 外层列表语义由父视图决定（本次已改行内日期）
- SKIP（播客）第三方音频无字幕轨，无内容可加

## 目录/数据页（44 FIX / 7 SKIP）

### `views/Agent.astro`
- FIX `:214` — 覆盖度小字 opacity .65 对比不足 → `--ink-3`
- FIX `:233` — 0% 涨幅误用下跌红色 → 中性色
- FIX `:262,1063,1078` — 复制按钮“已复制”无播报 → `aria-live="polite"`
- FIX `:258,1059,1074` — 命令/片段 `<code>` → `translate="no"`
- FIX `:291` — 英文模式出现全角冒号 → 按语言
- FIX `:471` — 发布说明 `<pre>` 可滚动不可聚焦 → `tabindex="0"`
- FIX `:635,682,958` — 横向滚动表格不可键盘 → `tabindex` + 内嵌焦点环
- FIX `:752,992` — 版本日期小字对比不足 → `--ink-3`
- FIX `:891-897` — 硬编码 `en-US` 分组 + 英文单位 → 本地化
- FIX `:803` — 图表系列英文名 → 本地化
- FIX `:1054` — 徽章 `<img>` 只有 height → 补 width
- FIX `:1126` — `<details>` summary 无 hover → 加 hover

### `views/Best.astro`
- FIX `:92` — 空列表空白结论 → `—`
- FIX `:132` — 表格无空状态 → 本地化空行
- FIX `:116` — 滚动表不可聚焦 → `tabindex`
- FIX `:217` — FAQ summary 无 hover → 加 hover

### `views/Bench.astro`
- FIX `:279-280` — 命令缺 `translate="no"`
- FIX `:295` — 模型切换 div → `<nav aria-label>`
- FIX `:319,485` — 表格滚动区不可聚焦 → `tabindex` + 焦点环
- FIX `:370,577` — 图表容器横向滚动不可聚焦 → `tabindex`
- FIX `:390` — 象限注释对比不足 → opacity .75
- FIX `:480-481` — 中文摘要里英文单位 → 本地化
- FIX `:548,579` — 图例/aria 英文 → 本地化描述
- FIX `:634-641` — 热力图不可聚焦/表头无 scope → `tabindex` + `aria-label` + `scope`
- FIX `:662` — 热力格仅颜色表达数值 → 视觉隐藏百分比
- FIX `:682` — “generated” 硬编码英文 → 生成于

### `views/Usage.astro`
- FIX `:240` — 中文句号 ASCII + 片段 → `。` + `translate="no"`
- FIX `:288` — 下滑项误用绿色 → 按符号 up/down
- FIX `:289` — 中文里英文复数 tokens → token
- FIX `:299,301` — 隐藏 radio 上误用 tablist/tab → `role=group` + 原生 radio
- FIX `:485` — 窗口 radio 焦点不可见 → label `:focus-visible`
- FIX `:317,373` — 表格滚动区不可聚焦 → `tabindex`
- FIX `:324,328,379` — 表头 Tokens/OR rank 未译 → Token / OR 排名
- FIX `:469` — 长名称撑破卡片 → `max-width:100%` + ellipsis

### `views/UsageModels.astro`
- FIX `:87,116-118` — 同上句号/tablist → `。` + `role=group`
- FIX `:248` — 窗口 radio 焦点不可见 → label `:focus-visible`
- FIX `:137` — 表格滚动区不可聚焦 → `tabindex`
- FIX `:165-166,192,143` — 开源/闭源、模型数、Tokens 未译 → 本地化
- FIX `:240` — 长作者名溢出 → ellipsis

- SKIP `Usage:295 / UsageModels:112` — 日/周/月状态入 URL 需路由改造
- SKIP `Bench:686` — tooltip 未 aria-describedby 关联（数值在表格可读）
- SKIP `Agent:676` — 全量指标 summary 去 marker（视觉重设计）
- SKIP `Best:208` — `＋/－` 伪元素进入可访问名（CSS alt-text 兼容性差）

## 次级页面（27 FIX / 8 SKIP）

- FIX `Compare.astro:53` / `Vs.astro:212` / `Data.astro:71` / `Forms.astro:66` / `Sponsor.astro:100` / `About.astro:34` — 面包屑 `/` 装饰 → `aria-hidden`
- FIX `Vs.astro:233-234` — nav 按钮 `→` 被读 → 包 `aria-hidden`
- FIX `Vs.astro:255-261` — 对比表滚动区不可聚焦 + th 无 scope → `tabindex/role/aria-label` + `scope`
- FIX `Vs.astro:268-269` — “▲ better” 仅色/符 → glyph `aria-hidden` + 视觉隐藏“更优”
- FIX `Data.astro:44-45` — 引用模板直引号 → 中文引号
- FIX `Data.astro:82-88` — 下载表滚动区 + th → `tabindex/role` + `scope`
- FIX `Data.astro:107,123,124,147` — 可滚动 `<pre>` 不可聚焦 → `tabindex` + 标签
- FIX `Forms.astro:75,79` — `list-style:none` 丢列表语义 → `role="list"`
- FIX `Forms.astro:92-101` — 榜单表滚动区 + th → `tabindex/role` + `scope`
- FIX `Forms.astro:105-111` — 形态无上榜时无空态 → 本地化空行
- FIX `Forms.astro:150` — 中文页硬编码英文眉标 → 对比
- FIX `Sponsor.astro:110,176-177` — 外链新标签无提示 → aria-label 注明
- FIX `Sponsor.astro:123` — 装饰序号 01–04 → `aria-hidden`
- FIX `Sponsor.astro:158` — 规则 UL 丢列表语义 → `role="list"`
- FIX `About.astro:204` — 空 `<a id>` 锚点 → id 移到 `<section>`
- FIX `About.astro:116-117,167-169,256-257` — 权重/变更/图例表 th 无 scope → `scope="col"`
- FIX `NotFound.astro:55` — 装饰 `←` → `aria-hidden`
- FIX `NotFound.astro:56` — 打开命令面板按钮无提示 → `aria-haspopup="dialog"`
- SKIP `Sponsor.astro:20` — “693 个页面”静态计数（无动态源，改动易失真）
- SKIP `About` — box-header 文字标签转标题会破坏视觉/层级（歧义）
- SKIP 各数据表 `<caption>` — 缺视觉隐藏工具类，加可见标题会改设计

## 交互组件（33 FIX / 20 SKIP）

- FIX `CommandPalette.tsx:211` — Tab 强制回输入框导致关闭键不可达 → 输入/关闭键循环
- FIX `CompareBoard.tsx:351` — 触发按钮 aria-label 缺已选名 → 含选中名 + aria-controls
- FIX `CompareBoard.tsx:224,320,390` — 弹层关闭焦点落地 body → 回到触发按钮
- FIX `CompareBoard.tsx:551` — “best in row” 英文 → 本行最优
- FIX `CompareBoard.tsx:568` — 空态 h3 跳级 → `aria-level=2`
- FIX `HomeConsole.tsx:118-159` — tablist 无方向键/Home/End → 键盘切换 + roving tabindex
- FIX `HomeConsole.tsx:138,170-175` — tab 与面板未关联 → id/aria-controls/role=tabpanel
- FIX `HomeConsole.tsx:199-251` — listbox/option 包裹 a/button 非法 → list/item + aria-current
- FIX `HomeConsole.tsx:161` — 结果计数静默变化 → `aria-live`
- FIX `HomeConsole.tsx:197` — 装饰 ↵ 暴露 → `aria-hidden`
- FIX `HomeConsole.tsx:207-220` — display:contents 链接无焦点环 → 行内高亮
- FIX `HomeConsole.tsx:137` — 原生搜索清除图标重复 → 隐藏
- FIX `PinTray.tsx:34-42,58-81` — 删除/清空后焦点丢到 body → 移到下一个 × 或 #main
- FIX `PodcastPlayer.tsx:29-38,126` — 原始 ISO 日期 → Intl
- FIX `PodcastPlayer.tsx:155` — 进度条只有数字 → `aria-valuetext`
- FIX `RankBoard.tsx:328` — 涨跌原因仅在 title → `role=img` + aria-label
- FIX `RankBoard.tsx:461,555` — 表格/移动卡列表无名称 → `aria-label`
- FIX `RankBoard.tsx:452` — 分组标题 plain span → `role=heading level=2`
- FIX `RankBoard.tsx:464` — “#” 表头含义不明 → 官方排名
- FIX `RankBoard.tsx:484` — 钉选表头英文 → Pin/钉选
- FIX `RankBoard.tsx:555-595` — 移动卡 `<a>` 包 `<button>` 非法 → div 行 + 名称链接
- FIX `RankBoard.tsx:582-586` — 已钉选仍说 Pin → unpin
- FIX `RankBoard.tsx:419,429` — 空态 h3 跳级 → `aria-level=2`
- FIX `VideoGrid.tsx:7-16,120` — 原始 ISO 日期 → Intl
- FIX `VideoGrid.tsx:27-38,81-85` — 激活缩略图后焦点丢失 → 聚焦 iframe
- FIX `GroupPos.astro:15` — 无 role 的 span 上 aria-label 被忽略 → `role=img`
- FIX `NewsRow.astro:9-23` — 日期 span/slice → `<time>` + Intl
- FIX `Newsletter.astro:32-39` — 错误未关联字段 → `aria-describedby` + `spellcheck=false`
- FIX `Newsletter.astro:54-62` — 校验失败无 `aria-invalid`/不回焦 → 已加
- FIX `RankView.astro:93-95` — 面包屑 div + 裸 `/` → `nav` + `aria-current`
- FIX `charts/LineChart.astro:59-68` — 图 aria 硬编码中文/漏单位 → 路由语言 + unit
- SKIP `CommandPalette:275,315` — combobox + aria-activedescendant 模式正确（焦点留在输入框，故意）
- SKIP `CompareBoard:452` — listbox 内加 live region 需重构弹层
- SKIP `HomeConsole:31` — 当前 job 入 URL 需路由改造
- SKIP `PinTray:68` — 清空无确认/撤销（破坏性 UX 决策）
- SKIP `PodcastPlayer:82,109,157` — 第三方音频无字幕；播放键标签已切换；逐秒 aria-live 会刷屏
- SKIP `RankBoard:489,343,353` — 行点击有名称链接键盘路径；分段筛选 aria-current 为样式钩子；移动端排序需新 UI
- SKIP `VideoGrid:73,105` — 结果计数需产品改动；缩略图比例与源一致且 CSS 预留空间
- SKIP `NewsRow:21` — 新标签提示需父列表统一；列表语义在父视图
- SKIP `Newsletter:18,61` — 静态站无 no-JS 后端；加载文案需产品文案
- SKIP `RankView:66` — 中文页英文 meta description（既有双语串，产品文案）
- SKIP `LineChart:55` — 轴刻度仅 MM-DD（空间受限，tooltip/表补全）

## 统计页函数 `functions/stats/[[path]].ts`（11 FIX + 卡片等高）

- FIX `:851` — KPI 卡片行高不齐（auto-fit 产生 8+2 两行异高）→ `repeat(5,minmax(0,1fr))` + `grid-auto-rows:1fr`，桌面 5×2 / ≤620px 2×5 全部等高
- FIX `:831` — 缺 `theme-color` → `#f7eee3`
- FIX `:836` — 缺 `color-scheme` → `light`
- FIX `:841` — 无可见焦点样式 → `a/button:focus-visible` 强调描边
- FIX `:841` — 缺 skip link → `.skip` + `#main` + `role="main"`
- FIX `:854` — KPI 数值非等宽 → `tabular-nums`
- FIX `:845` — `<b>A</b>` 装饰 → `aria-hidden`
- FIX `:848` — `<nav>` 无标签 → `aria-label="统计时间范围"`
- FIX `:944` — 日趋势容器无 role/label → `role="img"` + aria-label
- FIX `:948` — 时段图容器同类 → `role="img"` + aria-label
- FIX `:568` — 表头无 `scope` → `scope="col"`
