/** 私有统计看板：/stats/ · Basic Auth（STATS_USER/STATS_PASS 或 D1 stats_auth），直读 D1 events，无新埋点；?days=7|30|90 · ?lang=zh|en（默认中文）· ?format=json 同一份数据；不缓存、不索引、不引外部资源 */

import { MAP_H, MAP_W, WORLD } from './_world';

interface Env { DB?: D1Database; STATS_USER?: string; STATS_PASS?: string }
const DAY = 86_400_000;
const NO_STORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
const HEADERS = { 'content-type': 'text/html; charset=utf-8', ...NO_STORE, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' };
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', ...NO_STORE };
const escapeHtml = (value: unknown): string => {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (c) => map[c] ?? c);
};
const safeEqual = (a: string, b: string): boolean => {
  const enc = new TextEncoder(), left = enc.encode(a), right = enc.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0, len = Math.max(left.length, right.length); i < len; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
};
const authorized = async (request: Request, env: Env): Promise<{ ok: boolean; configured: boolean }> => {
  const header = request.headers.get('authorization') ?? '';
  const basic = (): [string, string] | null => {
    if (!header.startsWith('Basic ')) return null;
    const raw = atob(header.slice(6)), cut = raw.indexOf(':');
    return cut < 0 ? null : [raw.slice(0, cut), raw.slice(cut + 1)];
  };
  if (env.STATS_USER && env.STATS_PASS) {
    try { const c = basic(); return { ok: !!c && safeEqual(c[0], env.STATS_USER) && safeEqual(c[1], env.STATS_PASS), configured: true }; }
    catch { return { ok: false, configured: true }; }
  }
  if (!env.DB) return { ok: false, configured: false };
  try {
    const stored = await env.DB.prepare('SELECT user, salt, hash FROM stats_auth WHERE id = 1').all();
    const row = stored.results?.[0] as { user?: string; salt?: string; hash?: string } | undefined;
    if (!row?.user || !row.salt || !row.hash) return { ok: false, configured: false };
    const creds = basic();
    if (!creds) return { ok: false, configured: true };
    const [user, pass] = creds, salt = Uint8Array.from(atob(row.salt), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 25_000, hash: 'SHA-256' }, key, 256);
    const hash = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { ok: safeEqual(user, row.user) && safeEqual(hash, row.hash), configured: true };
  } catch { return { ok: false, configured: false }; }
};
const fmt = (n: unknown): string => Number(n ?? 0).toLocaleString('en-US');
const pct = (n: number, d: number): string => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—');
const fmtDuration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60);
  if (!s) return '0s';
  if (s < 60) return `${s}s`;
  if (m < 60) return s % 60 ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
};
const normalizePath = (p: unknown): string => { const v = String(p ?? ''); return !v ? '(unknown)' : v === '/' ? v : v.replace(/\/$/, ''); };
type Lang = 'zh' | 'en';
const DELTA_UNIT = (v: number, up: boolean, unit: 'rel' | 'pp') => `${up ? '▲' : '▼'} ${up ? '+' : ''}${v.toFixed(1)}${unit === 'pp' ? 'pp' : '%'}`;
const L = <T,>(zh: T, en: T) => [zh, en] as const;
type PickL<T> = T extends readonly [infer Z, unknown] ? Z : T extends object ? { [K in keyof T]: PickL<T[K]> } : T;
const pickL = <T,>(node: T, i: 0 | 1): PickL<T> => {
  if (Array.isArray(node)) return node[i] as PickL<T>;
  const out: Record<string, unknown> = {}, src = node as Record<string, unknown>;
  for (const k in src) out[k] = pickL(src[k], i);
  return out as PickL<T>;
};
const RAW = {
  tagline: L('私有统计', 'Private Stats'), skip: L('跳到主要内容', 'Skip to main content'), rangeLabel: L('统计时间范围', 'Stats range'),
  sub: L(
    (r: string, t: string) => `${r} · 按北京时间分日 · 环比为等长上一周期 · 生成于 ${t}（北京时间）`,
    (r: string, t: string) => `${r} · daily by Beijing time · compare vs equal-length previous period · generated at ${t} (Beijing)`,
  ),
  cards: {
    views: L('页面浏览', 'Page Views'), viewsS: L((s: number) => `近 ${s} 个会话`, (s: number) => `${s} sessions`),
    visitors: L('独立访客', 'Unique Visitors'), visitorsS: L((a: number, d: number) => `${a} / ${d} 天有访问`, (a: number, d: number) => `${a} / ${d} days active`),
    returning: L('回访访客', 'Returning Visitors'), returningS: L((r: string) => `回访率 ${r}`, (r: string) => `return rate ${r}`),
    sessions: L('会话', 'Sessions'), sessionsS: L((p: string) => `人均 ${p} 页`, (p: string) => `${p} pages / session`),
    dwell: L('平均停留', 'Avg Dwell'), dwellS: L('每次页面浏览', 'per page view'),
    read: L('读完率', 'Read-Through'), readS: L('滚动 ≥ 75% 的页面', 'scrolled ≥ 75%'),
    bounce: L('单页会话', 'Single-Page'), decision: L('决策会话', 'Decision Sessions'),
    decisionS: L((p: string) => `决策率 ${p}`, (p: string) => `decision rate ${p}`),
    outbound: L('外链点击', 'Outbound Clicks'), outboundS: L((c: string) => `对比 ${c} 次`, (c: string) => `vs ${c} compare`),
    plays: L('站内播放', 'Plays'), playsS: L('播客 + 视频', 'podcast + video'),
    search: L('搜索选中', 'Search Picks'), searchS: L((p: string) => `占会话 ${p}`, (p: string) => `${p} of sessions`),
    subscribe: L('订阅', 'Subscribes'), subscribeS: L((p: string) => `订阅率 ${p}`, (p: string) => `rate ${p}`),
  },
  funnelTitle: L('转化漏斗 · 浏览到订阅', 'Conversion Funnel · View to Subscribe'),
  funnelNote: L('按 session 去重；同一会话可同时计入多个行为', 'Deduplicated by session; one session can count toward multiple actions'),
  funnelViews: L('浏览会话', 'View sessions'), funnelDecision: L('决策会话', 'Decision sessions'), funnelSubscribe: L('订阅会话', 'Subscribe sessions'),
  funnelOfViews: L((p: string) => `占浏览会话 ${p}`, (p: string) => `${p} of view sessions`), funnelEmpty: L('暂无会话数据', 'No session data yet'),
  heatTitle: L('星期 × 时段（北京时间）', 'Weekday × Hour (Beijing)'), heatAria: L('按星期与小时的页面浏览热力图', 'Heatmap of page views by weekday and hour'),
  heatLegend: L((max: string) => `颜色越深 = 浏览越多（峰值 ${max}）`, (max: string) => `Darker = more views (peak ${max})`),
  heatDays: L(['周一', '周二', '周三', '周四', '周五', '周六', '周日'], ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']),
  heatCell: L(
    (day: string, h: string, v: string) => `${day} ${h}:00–${h}:59（北京时间）· ${v} 次浏览`,
    (day: string, h: string, v: string) => `${day} ${h}:00–${h}:59 (Beijing) · ${v} views`,
  ),
  delta: { flat: L('→ 持平', '→ flat'), prev: L('较上期 —', 'vs prev —'), unit: L(DELTA_UNIT, DELTA_UNIT) },
  chartAria: L('每日页面浏览与会话趋势图', 'Daily page views and sessions trend'),
  hoursTitle: L('访问时段（北京时间）', 'Visits by Hour (Beijing)'), hoursAria: L('24 小时访问时段分布图', '24-hour visits distribution'),
  mapTitle: L('国家 / 地区分布', 'Countries / Regions'),
  mapSvgAria: L('访问来源世界地图，有流量的国家/地区高亮', 'World map of traffic sources; countries with traffic highlighted'),
  mapLabel: L((n: number) => `颜色越深 = 会话越多 · 共 ${n} 个地区`, (n: number) => `Darker = more sessions · ${n} regions`),
  deviceTitle: L('设备：移动端 vs 电脑端', 'Devices: Mobile vs Desktop'), deviceSub: L('设备型号占比 · 环比上期', 'Device model share · vs previous period'),
  splitAria: L((m: string, d: string) => `移动端 ${m}%，电脑端 ${d}%`, (m: string, d: string) => `Mobile ${m}%, desktop ${d}%`),
  legendMobile: L('手机 / 平板', 'Phone / tablet'), legendDesktop: L('电脑', 'Desktop'), legendUnknown: L('未知', 'Unknown'),
  mobile: L('移动端', 'Mobile'), desktop: L('电脑端', 'Desktop'), typeMobile: L('移动', 'Mobile'), typeDesktop: L('电脑', 'Desktop'), typeUnknown: L('未知', 'Unknown'),
  devName: { m: L('手机', 'Phone'), t: L('平板', 'Tablet'), d: L('桌面', 'Desktop'), '??': L('未知', 'Unknown') },
  modelUnknown: L((n: string) => `${n}（未识别型号）`, (n: string) => `${n} (model unknown)`),
  deviceUnknown: L('未知设备', 'Unknown device'), linuxDesktop: L('Linux 桌面', 'Linux desktop'),
  noDevice: L('暂无设备数据', 'No device data yet'), noModels: L('暂无型号数据', 'No model data yet'),
  pagesTitle: L('页面 Top · 浏览 / 停留 / 读完率', 'Top Pages · Views / Dwell / Read-Through'),
  deepTitle: L('阅读深度 Top（按总停留）', 'Deep Reads Top (by total dwell)'),
  deepEmpty: L('还没有停留数据，部署后新的访问会开始上报', 'No dwell data yet; new visits will report after deploy'),
  entriesTitle: L('入口页 · 首屏落在哪里', 'Entry Pages · where sessions land'), exitsTitle: L('离开页 · 最后看的是哪页', 'Exit Pages · what was viewed last'),
  kindsTitle: L('内容类型表现', 'Content Types'), kindsWide: L('wide', 'wide'), refsTitle: L('来源域名', 'Referrers'), langTitle: L('语言', 'Languages'),
  utmTitle: L('活动来源（UTM）', 'Campaigns (UTM)'), searchTitle: L('搜索词', 'Search Queries'), outTitle: L('外链 Top', 'Top Outbound'), playTitle: L('站内播放', 'On-site Plays'),
  emptyGeneric: L('暂无数据', 'No data yet'), noRefs: L('暂无外部来源', 'No external referrers'), noUtm: L('暂无活动参数', 'No campaign parameters'),
  noSearch: L('暂无搜索选中', 'No search selections'), noOut: L('暂无外链点击', 'No outbound clicks'), noPlay: L('暂无播放', 'No plays'),
  th: {
    page: L('页面', 'Page'), views: L('浏览', 'Views'), dwell: L('平均停留', 'Avg dwell'), read: L('读完率', 'Read-through'),
    totalDwell: L('总停留', 'Total dwell'), avg: L('平均', 'Avg'), kind: L('内容类型', 'Type'),
    entry: L('首屏入口页', 'Entry page'), exit: L('最后离开页', 'Exit page'), sessions: L('会话', 'Sessions'),
    deviceModel: L('设备 / 型号', 'Device / model'), share: L('占比', 'Share'), wow: L('环比', 'WoW'),
    country: L('国家 / 地区', 'Country / region'), lang: L('语言', 'Language'), value: L('数值', 'Value'),
  },
  list: {
    sessionsViews: L((s: string, v: string) => `${s} 会话 · ${v} 浏览`, (s: string, v: string) => `${s} sessions · ${v} views`),
    views: L((v: string) => `${v} 浏览`, (v: string) => `${v} views`), selected: L((v: string) => `${v} 选中`, (v: string) => `${v} picks`),
    clicks: L((v: string) => `${v} 点击`, (v: string) => `${v} clicks`), times: L((v: string) => `${v} 次`, (v: string) => `${v}×`),
    zh: L('中文', '中文'), en: L('English', 'English'), unknown: L('未知', 'Unknown'),
  },
  tooltip: {
    times: L((v: string) => `${v} 次`, (v: string) => `${v}×`), views: L((v: string) => `${v} 次浏览`, (v: string) => `${v} views`),
    hours: L((h: string) => `${h}:00–${h}:59（北京时间）`, (h: string) => `${h}:00–${h}:59 (Beijing)`),
  },
  chart: { views: L('浏览', 'Views'), sessions: L('会话', 'Sessions'), hoursTitle: L('访问时段分布（北京时间）', 'Visits by hour (Beijing)') },
  langName: L('中文', 'English'),
  dayTitles: L((d: string, v: number, s: number) => `${d} · ${v} 次 · ${s} 会话`, (d: string, v: number, s: number) => `${d} · ${v} views · ${s} sessions`),
  hourTitles: L((h: string, v: number) => `${h}:00–${h}:59（北京时间）· ${v} 次浏览`, (h: string, v: number) => `${h}:00–${h}:59 (Beijing) · ${v} views`),
  footer: L('数据源：Cloudflare D1 · events 表，保留 90 天。此页面不缓存、不索引，仅限 Basic Auth 账号访问。', 'Source: Cloudflare D1 events table, 90-day retention. Not cached, not indexed, Basic Auth only.'),
  footer2: L('停留时长在页面离开或切换时上报（仅统计可见时间），设备型号由浏览器 UA 归类后只保存型号名；修改密码运行 node ops/set-stats-password.mjs。', 'Dwell is reported on page leave/switch (visible time only); device models are classified from the browser UA and stored as the model name only; run node ops/set-stats-password.mjs to change the password.'),
};
const ZH = pickL(RAW, 0);
const EN = pickL(RAW, 1);
const LANGS: Record<Lang, typeof ZH> = { zh: ZH, en: EN };

const langFrom = (request: Request): Lang =>
  new URL(request.url).searchParams.get('lang') === 'en' ? 'en' : 'zh';

const KIND_RULES: [RegExp, string, string][] = [
  [/^\/$/, '首页', 'Home'], [/^\/agent\//, 'Agent 详情', 'Agent detail'], [/^\/agents$/, 'Agent 列表', 'Agent list'],
  [/^\/news\//, '新闻详情', 'News detail'], [/^\/news$/, '新闻列表', 'News list'], [/^\/blog\//, '博客详情', 'Blog detail'], [/^\/blog$/, '博客列表', 'Blog list'],
  [/^\/podcast\//, '播客详情', 'Podcast detail'], [/^\/podcast$/, '播客列表', 'Podcast list'], [/^\/video\//, '视频详情', 'Video detail'], [/^\/video$/, '视频列表', 'Video list'],
  [/^\/compare/, '对比', 'Compare'], [/^\/top/, '榜单', 'Ranks'], [/^\/bench/, '基准', 'Bench'], [/^\/usage/, '价格/用量', 'Usage'],
  [/^\/best/, '推荐榜', 'Best-of'], [/^\/vs/, 'VS 对比', 'VS'], [/^\/data/, '数据', 'Data'], [/^\/about/, '关于', 'About'],
];
const kindOf = (path: string, lang: Lang): string => {
  const s = path.replace(/^\/zh(?=\/|$)/, '') || '/';
  const hit = KIND_RULES.find(([re]) => re.test(s));
  return hit ? (lang === 'zh' ? hit[1] : hit[2]) : lang === 'zh' ? '其他' : 'Other';
};
type Row = Record<string, unknown>;
type QuerySpec = [sql: string, params?: unknown[]];
const batchQueries = async (env: Env, specs: QuerySpec[]): Promise<Row[][]> => {
  const db = env.DB!, results = await db.batch(specs.map(([sql, params = []]) => db.prepare(sql).bind(...params)));
  return results.map((result) => (result.results ?? []) as Row[]);
};
const rangeFrom = (request: Request): number => {
  const raw = Number(new URL(request.url).searchParams.get('days') ?? 7);
  return Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.trunc(raw))) : 7;
};
const DAY_MS = DAY, BEIJING_OFFSET = 8 * 3_600_000;
const beijingDayStart = (ms: number): number => Math.floor((ms + BEIJING_OFFSET) / DAY_MS) * DAY_MS - BEIJING_OFFSET;
const bjDate = (ms: number): string => new Date(ms + BEIJING_OFFSET).toISOString().slice(0, 10);
const bjDateTime = (ms: number): string => new Date(ms + BEIJING_OFFSET).toISOString().slice(0, 16).replace('T', ' ');
const periodFrom = (days: number, now = Date.now()) => {
  const todayStart = beijingDayStart(now), since = todayStart - (days - 1) * DAY_MS, until = now, prevSince = since - days * DAY_MS;
  return { since, until, prevSince, prevUntil: prevSince + (until - since) };
};
type Summary = { views: number; sessions: number; pagesPerSession: number; bounced: number; bounceRate: number; stayMs: number; avgDwell: number; readRate: number; decisionSessions: number; decisionRate: number; subscribeSessions: number; outbound: number; compare: number; searches: number; plays: number; subscribes: number; visitors: number; newVisitors: number; returningVisitors: number; returnRate: number };
type SessionAgg = { sessions: number; views: number; bounced: number };
type VisitorStats = { visitors: number; returning: number };
const toSessionAgg = (row?: Row): SessionAgg => ({ sessions: Number(row?.sessions ?? 0), views: Number(row?.views ?? 0), bounced: Number(row?.bounced ?? 0) });
const toVisitorStats = (row?: Row): VisitorStats => {
  const visitors = Number(row?.visitors ?? 0);
  return { visitors, returning: Math.max(0, Math.min(visitors, Number(row?.ret ?? 0))) };
};
const summarize = (totalsRows: Row[], sessionAgg: SessionAgg, decisionSessions: number, subscribeSessions: number, stay: Row | undefined, visitor: VisitorStats): Summary => {
  const byEvent: Record<string, number> = {};
  for (const r of totalsRows) byEvent[String(r.event)] = Number(r.n);
  const { sessions, views, bounced } = sessionAgg, stayMs = Number(stay?.ms ?? 0), segs = Number(stay?.segs ?? 0), full = Number(stay?.full ?? 0);
  const { visitors, returning } = visitor;
  return { views, sessions, pagesPerSession: sessions ? views / sessions : 0, bounced, bounceRate: sessions ? bounced / sessions : 0, stayMs, avgDwell: views ? stayMs / views : 0, readRate: segs ? full / segs : 0, decisionSessions, decisionRate: sessions ? decisionSessions / sessions : 0, subscribeSessions, outbound: byEvent.out ?? 0, compare: byEvent.compare ?? 0, searches: byEvent.search ?? 0, plays: byEvent.play ?? 0, subscribes: byEvent.subscribe ?? 0, visitors, newVisitors: Math.max(0, visitors - returning), returningVisitors: returning, returnRate: visitors ? returning / visitors : 0 };
};
type DeviceRow = { d: string; m: string; n: number };
type DeviceSplit = { mobile: number; desktop: number; unknown: number };
const splitDevices = (rows: DeviceRow[]): DeviceSplit => {
  const out: DeviceSplit = { mobile: 0, desktop: 0, unknown: 0 };
  for (const r of rows) if (r.d === 'm' || r.d === 't') out.mobile += r.n; else if (r.d === 'd') out.desktop += r.n; else out.unknown += r.n;
  return out;
};
const DESKTOP_MODELS = new Set(['Mac', 'Windows', 'Linux', 'ChromeOS']);
const normalizeModelName = (raw: string): string => ((raw || '??') === 'K' ? 'Android' : raw || '??');
const normalizeDeviceRow = (row: DeviceRow): DeviceRow => {
  const m = normalizeModelName(row.m);
  let d = row.d === 'm' || row.d === 't' || row.d === 'd' ? row.d : '??';
  if (DESKTOP_MODELS.has(m)) d = 'd';
  else if (m === 'iPhone') d = 'm';
  else if (m === 'iPad') d = 't';
  else if (m !== '??') d = d === 't' ? 't' : 'm';
  return { d, m, n: row.n };
};
const aggregateDeviceRows = (rows: DeviceRow[]): DeviceRow[] => {
  const map = new Map<string, DeviceRow>();
  for (const row of rows) {
    const r = normalizeDeviceRow(row), key = `${r.d}|${r.m}`, hit = map.get(key);
    if (hit) hit.n += r.n; else map.set(key, { ...r });
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
};
const buildReport = async (env: Env, days: number, lang: Lang = 'zh') => {
  const { since, until, prevSince, prevUntil } = periodFrom(days), cur = [since, until], prev = [prevSince, prevUntil], todayStart = beijingDayStart(until);
  const VISITOR_SQL = `WITH cur AS (\n      SELECT DISTINCT vid FROM events\n      WHERE event = 'view' AND ts >= ? AND ts < ? AND COALESCE(vid, '') <> ''\n    ), allv AS (\n      SELECT vid, MIN(ts) AS first_ts FROM events\n      WHERE event = 'view' AND COALESCE(vid, '') <> ''\n      GROUP BY vid\n    )\n    SELECT COUNT(*) AS visitors,\n           COALESCE(SUM(CASE WHEN a.first_ts < ? THEN 1 ELSE 0 END), 0) AS ret\n    FROM cur JOIN allv a ON a.vid = cur.vid`;
  const ENTRY_EXIT_SQL = `WITH v AS (\n      SELECT session, path, ts, id,\n             ROW_NUMBER() OVER (PARTITION BY session ORDER BY ts ASC, id ASC) AS rn_first,\n             ROW_NUMBER() OVER (PARTITION BY session ORDER BY ts DESC, id DESC) AS rn_last\n      FROM events WHERE event = 'view' AND ts >= ? AND ts < ?\n    )\n    SELECT 'entry' AS k, path, COUNT(*) AS n FROM v WHERE rn_first = 1 GROUP BY path\n    UNION ALL\n    SELECT 'exit' AS k, path, COUNT(*) AS n FROM v WHERE rn_last = 1 GROUP BY path`;
  const SESSION_AGG = `SELECT COUNT(*) AS sessions, COALESCE(SUM(c), 0) AS views,\n              COALESCE(SUM(CASE WHEN c = 1 THEN 1 ELSE 0 END), 0) AS bounced\n       FROM (SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY session)`;
  const DECISION_SQL = "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND ts < ? AND event IN ('compare','out')";
  const STAY_AGG = "SELECT COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full FROM events WHERE ts >= ? AND ts < ? AND event = 'stay'";
  const eq = (ev: string, sel: string, tail = '') => `SELECT ${sel} FROM events WHERE ts >= ? AND ts < ? AND event = '${ev}'${tail}`;
  const DEV_SEL = "COALESCE(NULLIF(dev,''),'??') AS d, COALESCE(NULLIF(dm,''),'??') AS m, COUNT(*) AS n";
  const STAY_SEL = 'path, COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full';

  const specs: QuerySpec[] = [
    ['SELECT event, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? GROUP BY event', cur],
    [SESSION_AGG, cur], [DECISION_SQL, cur],
    [eq('subscribe', 'COUNT(DISTINCT session) AS n'), cur], [VISITOR_SQL, [...cur, since]],
    [eq('view', 'path, COUNT(*) AS n', ' GROUP BY path'), cur], [eq('stay', STAY_SEL, ' GROUP BY path'), cur],
    [eq('view', 'ref, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions', " AND COALESCE(ref,'') <> '' GROUP BY ref ORDER BY n DESC LIMIT 8"), cur],
    [eq('view', "COALESCE(NULLIF(country,''),'??') AS c, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions", ' GROUP BY c ORDER BY views DESC'), cur],
    [eq('view', "COALESCE(NULLIF(lang,''),'??') AS l, COUNT(*) AS n", ' GROUP BY l ORDER BY n DESC'), cur],
    [eq('view', DEV_SEL, ' GROUP BY d, m ORDER BY n DESC'), cur],
    [eq('search', 'q, COUNT(*) AS n', " AND COALESCE(q,'') <> '' GROUP BY q ORDER BY n DESC LIMIT 10"), cur],
    [eq('out', 'agent, COUNT(*) AS n', " AND COALESCE(agent,'') <> '' GROUP BY agent ORDER BY n DESC LIMIT 8"), cur],
    [eq('play', "COALESCE(NULLIF(path,''),'(unknown)') AS path, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions", ' GROUP BY path ORDER BY n DESC LIMIT 8'), cur],
    ["SELECT utm, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND COALESCE(utm,'') <> '' GROUP BY utm ORDER BY n DESC LIMIT 8", cur],
    [ENTRY_EXIT_SQL, cur],
    [eq('view', "strftime('%H', ts / 1000, 'unixepoch', '+8 hours') AS h, COUNT(*) AS n", ' GROUP BY h ORDER BY h'), cur],
    [eq('view', "strftime('%w', ts / 1000, 'unixepoch', '+8 hours') AS w, strftime('%H', ts / 1000, 'unixepoch', '+8 hours') AS h, COUNT(*) AS n", ' GROUP BY w, h ORDER BY w, h'), cur],
    [eq('view', "date(ts / 1000, 'unixepoch', '+8 hours') AS d, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions", ' GROUP BY d ORDER BY d'), cur],
    ['SELECT event, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? GROUP BY event', prev],
    [SESSION_AGG, prev], [DECISION_SQL, prev], [STAY_AGG, prev],
    [eq('view', DEV_SEL, ' GROUP BY d, m'), prev], [VISITOR_SQL, [...prev, prevSince]],
  ];
  const [
    totalsRows = [], sessionRows = [], decisionRows = [], subscribeRows = [], visitorRows = [], pageRows = [], stayRows = [], refRows = [], countryRows = [], langRows = [], deviceRows = [],
    searchRows = [], outRows = [], playRows = [], utmRows = [], entryExitRows = [], hourRows = [], weekdayRows = [], dailyRows = [], pTotalsRows = [], pSessionRows = [], pDecisionRows = [],
    pStayRows = [], pDeviceRows = [], pVisitorRows = [],
  ] = await batchQueries(env, specs);
  const stayMap = new Map<string, { ms: number; segs: number; full: number }>();
  let totalStayMs = 0, totalSegs = 0, totalFull = 0;
  for (const r of stayRows) {
    const p = normalizePath(r.path), ms = Number(r.ms), segs = Number(r.segs), full = Number(r.full), hit = stayMap.get(p);
    totalStayMs += ms; totalSegs += segs; totalFull += full;
    if (hit) { hit.ms += ms; hit.segs += segs; hit.full += full; } else stayMap.set(p, { ms, segs, full });
  }
  const stayAgg = { ms: totalStayMs, segs: totalSegs, full: totalFull };
  const curSummary = summarize(totalsRows, toSessionAgg(sessionRows[0]), Number(decisionRows[0]?.n ?? 0), Number(subscribeRows[0]?.n ?? 0), stayAgg, toVisitorStats(visitorRows[0]));
  const prevSummary = summarize(pTotalsRows, toSessionAgg(pSessionRows[0]), Number(pDecisionRows[0]?.n ?? 0), 0, pStayRows[0], toVisitorStats(pVisitorRows[0]));
  const dailyMap = new Map(dailyRows.map((r) => [String(r.d), { views: Number(r.views), sessions: Number(r.sessions) }]));
  const daily = Array.from({ length: days }, (_, i) => {
    const date = bjDate(todayStart - (days - 1 - i) * DAY_MS), hit = dailyMap.get(date);
    return { date, views: hit?.views ?? 0, sessions: hit?.sessions ?? 0 };
  });
  const pageMap = new Map<string, number>();
  for (const r of pageRows) { const p = normalizePath(r.path); pageMap.set(p, (pageMap.get(p) ?? 0) + Number(r.n)); }
  const pages = [...pageMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([path, views]) => {
    const s = stayMap.get(path);
    return { path, views, segs: s?.segs ?? 0, avgDwell: s ? s.ms / views : 0, readRate: s?.segs ? s.full / s.segs : 0 };
  });
  const deepRead = [...pageMap.entries()].map(([path, views]) => {
    const s = stayMap.get(path);
    return { path, views, segs: s?.segs ?? 0, totalMs: s?.ms ?? 0, avgDwell: s && views ? s.ms / views : 0 };
  }).filter((p) => p.totalMs > 0).sort((a, b) => b.totalMs - a.totalMs).slice(0, 8);
  const kindMap = new Map<string, { kind: string; views: number; ms: number; segs: number; full: number }>();
  const kindHit = (kind: string) => { const hit = kindMap.get(kind) ?? { kind, views: 0, ms: 0, segs: 0, full: 0 }; kindMap.set(kind, hit); return hit; };
  for (const [p, views] of pageMap) kindHit(kindOf(p, lang)).views += views;
  for (const [p, s] of stayMap) { const hit = kindHit(kindOf(p, lang)); hit.ms += s.ms; hit.segs += s.segs; hit.full += s.full; }
  const kinds = [...kindMap.values()].filter((k) => k.views > 0).map((k) => ({ ...k, avgDwell: k.ms / k.views, readRate: k.segs ? k.full / k.segs : 0 })).sort((a, b) => b.views - a.views);
  const toDev = (r: Row): DeviceRow => ({ d: String(r.d), m: String(r.m), n: Number(r.n) });
  const deviceCur = aggregateDeviceRows(deviceRows.map(toDev)), devicePrev = aggregateDeviceRows(pDeviceRows.map(toDev));
  const curSplit = splitDevices(deviceCur), prevSplit = splitDevices(devicePrev), curKnown = curSplit.mobile + curSplit.desktop, prevKnown = prevSplit.mobile + prevSplit.desktop;
  const curMobileShare = curKnown ? curSplit.mobile / curKnown : 0, prevMobileShare = prevKnown ? prevSplit.mobile / prevKnown : 0;
  const TL = LANGS[lang], devName: Record<string, string> = { ...TL.devName };
  const typeOf = (d: string): 'mobile' | 'desktop' | 'unknown' => (d === 'm' || d === 't' ? 'mobile' : d === 'd' ? 'desktop' : 'unknown');
  const modelLabel = (d: string, m: string): string =>
    !m || m === '??' ? (d === '??' ? TL.deviceUnknown : TL.modelUnknown(devName[d] ?? d))
    : d === 'd' ? (m === 'Mac' ? 'macOS' : m === 'Windows' ? 'Windows' : m === 'Linux' ? TL.linuxDesktop : m) : m;
  const modelMap = new Map<string, { key: string; type: string; label: string; views: number; prev: number }>();
  const addModels = (rows: DeviceRow[], field: 'views' | 'prev') => {
    for (const r of rows) {
      const key = `${r.d}|${r.m}`, hit = modelMap.get(key) ?? { key, type: typeOf(r.d), label: modelLabel(r.d, r.m), views: 0, prev: 0 };
      hit[field] += r.n; modelMap.set(key, hit);
    }
  };
  addModels(deviceCur, 'views'); addModels(devicePrev, 'prev');
  const models = [...modelMap.values()].map((m) => {
    const share = curSummary.views ? m.views / curSummary.views : 0, prevShare = prevSummary.views ? m.prev / prevSummary.views : null;
    return { ...m, share, prevShare, deltaPp: prevShare === null ? null : (share - prevShare) * 100 };
  }).sort((a, b) => b.views - a.views).slice(0, 12);
  const countries = countryRows.map((r) => ({ country: String(r.c), views: Number(r.views), sessions: Number(r.sessions) }));
  const hours = Array.from({ length: 24 }, (_, h) => {
    const key = String(h).padStart(2, '0'), hit = hourRows.find((r) => String(r.h) === key);
    return { hour: key, views: Number(hit?.n ?? 0) };
  });
  const heatCounts: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  let heatMax = 0;
  for (const r of weekdayRows) {
    const w = Number(r.w), h = Number(r.h), n = Number(r.n), row = heatCounts[w];
    if (!row || h < 0 || h > 23) continue;
    row[h] = n;
    if (n > heatMax) heatMax = n;
  }
  const heatmap = { max: heatMax, days: [1, 2, 3, 4, 5, 6, 0].map((dow) => ({ dow, counts: heatCounts[dow] ?? Array.from({ length: 24 }, () => 0) })) };
  const entryMap = new Map<string, number>(), exitMap = new Map<string, number>();
  for (const r of entryExitRows) {
    const p = normalizePath(r.path), n = Number(r.n), target = r.k === 'entry' ? entryMap : exitMap;
    target.set(p, (target.get(p) ?? 0) + n);
  }
  const topMap = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([path, n]) => ({ path, n }));
  return {
    range: { days, since: new Date(since).toISOString(), until: new Date(until).toISOString(), from: bjDate(since), to: bjDate(until) },
    totals: curSummary, prev: prevSummary, daily, pages, deepRead, kinds,
    referrers: refRows.map((r) => ({ host: String(r.ref), views: Number(r.n), sessions: Number(r.sessions) })),
    countries, languages: langRows.map((r) => ({ lang: String(r.l), views: Number(r.n) })),
    devices: deviceCur.map((r) => ({ device: r.d, model: r.m, views: r.n })),
    deviceSplit: { mobile: curSplit.mobile, desktop: curSplit.desktop, unknown: curSplit.unknown, mobileShare: curMobileShare, desktopShare: curKnown ? curSplit.desktop / curKnown : 0, prevMobileShare, deltaPp: prevKnown ? (curMobileShare - prevMobileShare) * 100 : null },
    deviceModels: models, entryPages: topMap(entryMap), exitPages: topMap(exitMap), hours, heatmap,
    searches: searchRows.map((r) => ({ query: String(r.q), selections: Number(r.n) })),
    outboundAgents: outRows.map((r) => ({ agent: String(r.agent), clicks: Number(r.n) })),
    plays: playRows.map((r) => ({ path: normalizePath(r.path), plays: Number(r.n), sessions: Number(r.sessions) })),
    campaigns: utmRows.map((r) => ({ utm: String(r.utm), views: Number(r.n) })),
  };
};
type Report = Awaited<ReturnType<typeof buildReport>>;
type RegionNameOf = { of: (code: string) => string | undefined };
const regionNames: Record<Lang, RegionNameOf | null> = (() => {
  try {
    const DN = (Intl as unknown as { DisplayNames?: new (locales: string[], opts: { type: string }) => RegionNameOf }).DisplayNames;
    return DN ? { zh: new DN(['zh-CN'], { type: 'region' }), en: new DN(['en-US'], { type: 'region' }) } : { zh: null, en: null };
  } catch { return { zh: null, en: null }; }
})();
const countryName = (code: string, lang: Lang = 'zh'): string => {
  if (code === '??') return lang === 'zh' ? '未知' : 'Unknown';
  try { return regionNames[lang]?.of(code) || code; } catch { return code; }
};
const deltaSpan = (value: number | null, unit: 'rel' | 'pp', lang: Lang = 'zh', invert = false): string => {
  if (value === null || !Number.isFinite(value)) return `<span class="delta flat">${lang === 'zh' ? '较上期 —' : 'vs prev —'}</span>`;
  if (Math.abs(value) < 0.05) return `<span class="delta flat">${lang === 'zh' ? '→ 持平' : '→ flat'}</span>`;
  const up = value > 0, good = invert ? !up : up;
  return `<span class="delta ${good ? 'good' : 'bad'}">${up ? '▲' : '▼'} ${up ? '+' : ''}${value.toFixed(1)}${unit === 'pp' ? 'pp' : '%'}</span>`;
};
const relDelta = (cur: number, prev: number): number | null => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
const ppDelta = (cur: number, prev: number): number | null => (prev > 0 || cur > 0 ? (cur - prev) * 100 : null);
const table = (title: string, rows: string, empty = '暂无数据', extra = ''): string => `
  <section class="panel${extra}">
    <h2>${escapeHtml(title)}</h2>
    ${rows || `<p class="empty">${escapeHtml(empty)}</p>`}
  </section>`;
const dataTable = (cols: { label: string; r?: boolean }[], rows: string[][]): string =>
  rows.length
    ? `<table class="dt"><thead><tr>${cols.map((c) => `<th scope="col"${c.r ? ' class="r"' : ''}>${escapeHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((cell, i) => `<td${cols[i]?.r ? ' class="r"' : ''}>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '';
const listRows = (rows: { label: string; value: string }[]): string => {
  if (!rows.length) return '';
  return `<table class="dt"><tbody>${rows.map((r) => `<tr><td>${escapeHtml(r.label)}</td><td class="r">${escapeHtml(r.value)}</td></tr>`).join('')}</tbody></table>`;
};
const renderMap = (report: Report, lang: Lang): string => {
  const { countries } = report;
  const data = new Map(countries.filter((c) => c.country.length === 2).map((c) => [c.country, c]));
  const maxSessions = Math.max(...countries.map((c) => c.sessions), 1);
  const worldById = new Map(WORLD.map((c) => [c.id, c]));
  const paths = WORLD.map((c) => {
    const d = data.get(c.id);
    const op = d ? Math.min(0.95, 0.22 + 0.73 * Math.sqrt(d.sessions / maxSessions)) : 0;
    const title = d
      ? `<title>${escapeHtml(countryName(c.id, lang))} · ${fmt(d.views)} ${lang === 'zh' ? '浏览' : 'views'} · ${fmt(d.sessions)} ${lang === 'zh' ? '会话' : 'sessions'}</title>`
      : '';
    return `<path d="${c.d}" class="cty${d ? ' lit' : ''}"${d ? ` style="fill-opacity:${op.toFixed(2)}"` : ''}>${title}</path>`;
  }).join('');
  // 110m 地图里没有的微型地区 / 城市国家：用经纬度补一个点
  const fallback: Record<string, [number, number]> = {
    HK: [114.17, 22.32],
    SG: [103.82, 1.35],
    MO: [113.54, 22.2],
    BH: [50.55, 26.07],
    MT: [14.41, 35.9],
    LU: [6.13, 49.61],
    CY: [33.43, 35.13],
  };
  const dots = countries
    .filter((c) => c.country.length === 2 && c.sessions > 0)
    .map((c) => {
      const w = worldById.get(c.country);
      if (w && w.area >= 8) return '';
      let pos: [number, number] | null = w ? [w.cx, w.cy] : null;
      if (!pos) {
        const fb = fallback[c.country];
        if (fb) pos = [Math.round(((fb[0] + 180) / 360) * MAP_W), Math.round(((90 - fb[1]) / 180) * MAP_H)];
      }
      if (!pos) return '';
      const r = Math.min(110, 26 + Math.sqrt(c.sessions) * 9);
      return `<circle cx="${pos[0]}" cy="${pos[1]}" r="${r.toFixed(0)}" class="dot"><title>${escapeHtml(countryName(c.country, lang))} · ${fmt(c.views)} ${lang === 'zh' ? '浏览' : 'views'} · ${fmt(c.sessions)} ${lang === 'zh' ? '会话' : 'sessions'}</title></circle>`;
    })
    .join('');
  return `<svg class="map-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="${lang === 'zh' ? '访问来源世界地图，有流量的国家/地区高亮' : 'World map of traffic sources; countries with traffic highlighted'}">${paths}${dots}</svg>`;
};

const renderHtml = (report: Report, lang: Lang): string => {
  const T = LANGS[lang], { totals, prev, daily } = report;
  const max = Math.max(...daily.map((d) => d.views), 1), rangeLabel = `${report.range.from} → ${report.range.to}`;
  const activeDays = daily.filter((d) => d.views > 0).length;
  const mono = (s: string) => `<span class="mono">${s}</span>`, pathSpan = (p: string) => `<span class="path">${escapeHtml(p)}</span>`;
  const C = T.cards, card = (k: string, v: string, s: string, d: string) => ({ k, v, s, d });
  const rel = (a: number, b: number) => deltaSpan(relDelta(a, b), 'rel', lang), pp = (a: number, b: number, invert = false) => deltaSpan(ppDelta(a, b), 'pp', lang, invert);
  const cards = [
    card(C.views, fmt(totals.views), C.viewsS(totals.sessions), rel(totals.views, prev.views)),
    card(C.visitors, fmt(totals.visitors), C.visitorsS(activeDays, report.range.days), rel(totals.visitors, prev.visitors)),
    card(C.returning, fmt(totals.returningVisitors), C.returningS(pct(totals.returningVisitors, totals.visitors)), pp(totals.returnRate, prev.returnRate)),
    card(C.sessions, fmt(totals.sessions), C.sessionsS(totals.pagesPerSession.toFixed(2)), rel(totals.sessions, prev.sessions)),
    card(C.dwell, fmtDuration(totals.avgDwell), C.dwellS, rel(totals.avgDwell, prev.avgDwell)),
    card(C.read, totals.readRate ? pct(totals.readRate, 1) : '—', C.readS, pp(totals.readRate, prev.readRate)),
    card(C.bounce, pct(totals.bounced, totals.sessions), `${fmt(totals.bounced)} / ${fmt(totals.sessions)}`, pp(totals.bounceRate, prev.bounceRate, true)),
    card(C.decision, fmt(totals.decisionSessions), C.decisionS(pct(totals.decisionSessions, totals.sessions)), rel(totals.decisionSessions, prev.decisionSessions)),
    card(C.outbound, fmt(totals.outbound), C.outboundS(fmt(totals.compare)), rel(totals.outbound, prev.outbound)),
    card(C.plays, fmt(totals.plays), C.playsS, rel(totals.plays, prev.plays)),
    card(C.search, fmt(totals.searches), C.searchS(pct(totals.searches, totals.sessions)), rel(totals.searches, prev.searches)),
    card(C.subscribe, fmt(totals.subscribes), C.subscribeS(pct(totals.subscribeSessions, totals.sessions)), rel(totals.subscribes, prev.subscribes)),
  ];
  const chart = daily.map((d, i) => {
    const h = d.views ? Math.max(3, Math.round((d.views / max) * 100)) : 1, step = Math.ceil(daily.length / 18);
    const showDate = i % step === 0, showCount = daily.length <= 31 || d.views === max;
    return `<div class="day" title="${escapeHtml(T.dayTitles(d.date, d.views, d.sessions))}">
        <span class="bar" style="height:${h}%"></span>
        <span class="count">${showCount && d.views ? d.views : ''}</span>
        <span class="date">${showDate ? escapeHtml(d.date.slice(5)) : ''}</span>
      </div>`;
  }).join('');
  const pages = dataTable(
    [{ label: T.th.page }, { label: T.th.views, r: true }, { label: T.th.dwell, r: true }, { label: T.th.read, r: true }],
    report.pages.map((p) => [pathSpan(p.path), mono(fmt(p.views)), mono(p.segs > 0 ? fmtDuration(p.avgDwell) : '—'), mono(p.segs > 0 ? pct(p.readRate, 1) : '—')]),
  );
  const deepRead = dataTable(
    [{ label: T.th.page }, { label: T.th.totalDwell, r: true }, { label: T.th.avg, r: true }, { label: T.th.views, r: true }],
    report.deepRead.map((p) => [pathSpan(p.path), mono(fmtDuration(p.totalMs)), mono(fmtDuration(p.avgDwell)), mono(fmt(p.views))]),
  );
  const kinds = dataTable(
    [{ label: T.th.kind }, { label: T.th.views, r: true }, { label: T.th.dwell, r: true }, { label: T.th.read, r: true }],
    report.kinds.map((k) => [escapeHtml(k.kind), mono(fmt(k.views)), mono(k.segs > 0 ? fmtDuration(k.avgDwell) : '—'), mono(k.segs > 0 ? pct(k.readRate, 1) : '—')]),
  );
  const entries = dataTable([{ label: T.th.entry }, { label: T.th.sessions, r: true }], report.entryPages.map((p) => [pathSpan(p.path), fmt(p.n)]));
  const exits = dataTable([{ label: T.th.exit }, { label: T.th.sessions, r: true }], report.exitPages.map((p) => [pathSpan(p.path), fmt(p.n)]));
  const split = report.deviceSplit, knownSplit = split.mobile + split.desktop, splitTotal = Math.max(knownSplit, 1);
  const mobilePct = knownSplit ? (split.mobile / splitTotal) * 100 : 0, desktopPct = knownSplit ? 100 - mobilePct : 0;
  const splitBar = knownSplit > 0
    ? `<div class="device-head">
      <div><span class="big mono">${((split.mobile / splitTotal) * 100).toFixed(0)}%</span><span class="muted">${T.mobile}</span>${deltaSpan(split.deltaPp, 'pp', lang)}</div>
      <div><span class="big mono">${((split.desktop / splitTotal) * 100).toFixed(0)}%</span><span class="muted">${T.desktop}</span></div>
    </div>
    <div class="split" role="img" aria-label="${escapeHtml(T.splitAria(mobilePct.toFixed(0), desktopPct.toFixed(0)))}">
      <span class="seg mobile" style="width:${mobilePct}%"></span>
      <span class="seg desktop" style="width:${desktopPct}%"></span>
    </div>
    <div class="legend"><span><i class="sw mobile"></i>${T.legendMobile} ${fmt(split.mobile)}</span><span><i class="sw desktop"></i>${T.legendDesktop} ${fmt(split.desktop)}</span>${split.unknown ? `<span><i class="sw unknown"></i>${T.legendUnknown} ${fmt(split.unknown)}</span>` : ''}</div>`
    : `<div class="split" role="img" aria-label="${escapeHtml(`${T.legendUnknown} ${fmt(split.unknown)}`)}"><span class="seg unknown" style="width:100%"></span></div>
    <div class="legend"><span><i class="sw unknown"></i>${T.legendUnknown} ${fmt(split.unknown)}</span></div>`;
  const typeName: Record<string, string> = { mobile: T.typeMobile, desktop: T.typeDesktop, unknown: T.typeUnknown };
  const models = dataTable(
    [{ label: T.th.deviceModel }, { label: T.th.views, r: true }, { label: T.th.share, r: true }, { label: T.th.wow, r: true }],
    report.deviceModels.map((m) => [
      `<span class="tag ${m.type}">${typeName[m.type]}</span> ${escapeHtml(m.label)}`,
      mono(fmt(m.views)), mono(pct(m.share, 1)), mono(deltaSpan(m.deltaPp, 'pp', lang)),
    ]),
  );
  const countryTable = dataTable(
    [{ label: T.th.country }, { label: T.th.sessions, r: true }, { label: T.th.views, r: true }, { label: T.th.share, r: true }],
    report.countries.slice(0, 12).map((c) => [
      `<span class="flag">${escapeHtml(countryName(c.country, lang))}</span>`,
      mono(fmt(c.sessions)), mono(fmt(c.views)), mono(pct(totals.views ? c.views / totals.views : 0, 1)),
    ]),
  );
  const maxHour = Math.max(...report.hours.map((h) => h.views), 1);
  const hourBars = report.hours.map((h) => {
    const height = h.views ? Math.max(4, Math.round((h.views / maxHour) * 100)) : 1, peak = h.views === maxHour && h.views > 0;
    return `<div class="hour" title="${escapeHtml(T.hourTitles(String(h.hour), h.views))}">
        <span class="hbar${peak ? ' peak' : ''}" style="height:${height}%"></span>
        <span class="hlabel">${Number(h.hour) % 6 === 0 ? Number(h.hour) : ''}</span>
      </div>`;
  }).join('');
  const chartPayload = JSON.stringify({
    daily: daily.map((d) => ({ date: d.date, views: d.views, sessions: d.sessions })),
    hours: report.hours.map((h) => ({ hour: Number(h.hour), views: h.views })),
  }).replace(/</g, '\\u003c');
  const refs = listRows(report.referrers.map((r) => ({ label: r.host, value: T.list.sessionsViews(fmt(r.sessions), fmt(r.views)) })));
  const languages = listRows(report.languages.map((r) => ({ label: r.lang === 'zh' ? T.list.zh : r.lang === 'en' ? T.list.en : T.list.unknown, value: fmt(r.views) })));
  const campaigns = listRows(report.campaigns.map((r) => ({ label: r.utm, value: T.list.views(fmt(r.views)) })));
  const searches = listRows(report.searches.map((r) => ({ label: r.query, value: T.list.selected(fmt(r.selections)) })));
  const outs = listRows(report.outboundAgents.map((r) => ({ label: r.agent, value: T.list.clicks(fmt(r.clicks)) })));
  const plays = listRows(report.plays.map((r) => ({ label: r.path, value: T.list.times(fmt(r.plays)) })));
  const heat = report.heatmap, heatMax = Math.max(heat.max, 1);
  const heatHead = `<div class="heat-row heat-head"><span class="hday"></span>${Array.from({ length: 8 }, (_, i) => `<span class="htick" style="grid-column:span 3">${i * 3}</span>`).join('')}</div>`;
  const heatRows = heat.days.map((d, i) => {
    const label = T.heatDays[i] ?? '', cells = d.counts.map((n, h) => {
      const hour = String(h).padStart(2, '0'), mix = n > 0 ? Math.round(18 + Math.sqrt(n / heatMax) * 82) : 0;
      const style = n > 0 ? ` style="background:color-mix(in srgb,var(--accent) ${mix}%,var(--paper-3))"` : '', title = n > 0 ? ` title="${escapeHtml(T.heatCell(label, hour, fmt(n)))}"` : '';
      return `<span class="hcell${n > 0 ? ' on' : ''}"${style}${title}></span>`;
    }).join('');
    return `<div class="heat-row"><span class="hday">${escapeHtml(label)}</span>${cells}</div>`;
  }).join('');
  const heatBlock = `<div class="heat" role="img" aria-label="${escapeHtml(T.heatAria)}">${heatHead}${heatRows}</div>
    <div class="heat-legend">${escapeHtml(T.heatLegend(fmt(heat.max)))}</div>`;
  const funnelSteps = [
    { label: T.funnelViews, n: totals.sessions },
    { label: T.funnelDecision, n: totals.decisionSessions },
    { label: T.funnelSubscribe, n: totals.subscribeSessions },
  ];
  const funnel = totals.sessions
    ? `<div class="funnel" role="list">${funnelSteps.map((step, i) => {
        const share = step.n / totals.sessions, width = step.n > 0 ? Math.max(1.5, share * 100) : 0;
        return `<div class="fstep" role="listitem">
            <div class="frow"><span class="fname">${escapeHtml(step.label)}</span><span class="mono">${fmt(step.n)}</span></div>
            <div class="fbar"><span class="fseg${i === 0 ? ' base' : ''}" style="width:${width.toFixed(1)}%"></span></div>
            <div class="fmeta">${escapeHtml(T.funnelOfViews(pct(step.n, totals.sessions)))}</div>
          </div>`;
      }).join('')}</div>
    <p class="panel-note">${escapeHtml(T.funnelNote)}</p>`
    : `<p class="empty">${escapeHtml(T.funnelEmpty)}</p>`;
  const activeCountries = report.countries.filter((c) => c.country.length === 2 && c.sessions > 0).length;
  const mapPanel = `<section class="panel wide map-panel">
    <h2>${T.mapTitle}</h2>
    <div class="mapgrid">
      <div class="mapwrap">${renderMap(report, lang)}<div class="maplabel">${escapeHtml(T.mapLabel(activeCountries))}</div></div>
      <div class="mapside">${countryTable || `<p class="empty">${T.emptyGeneric}</p>`}</div>
    </div>
  </section>`;
  const funnelPanel = `<section class="panel wide funnel-panel">
    <h2>${T.funnelTitle}</h2>
    ${funnel}
  </section>`;
  const hoursPanel = table(
    T.hoursTitle,
    `<div class="hours" id="hour-chart" role="img" aria-label="${escapeHtml(T.hoursAria)}">${hourBars}</div>
    <div class="subhead">${escapeHtml(T.heatTitle)}</div>${heatBlock}`,
    T.emptyGeneric,
  );
  const devicePanel = `<section class="panel">
    <h2>${T.deviceTitle}</h2>
    ${split.mobile + split.desktop + split.unknown > 0 ? splitBar : `<p class="empty">${T.noDevice}</p>`}
    <div class="subhead">${T.deviceSub}</div>
    ${models || `<p class="empty">${T.noModels}</p>`}
  </section>`;
  return `<!doctype html>\n<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1" />\n<meta name="robots" content="noindex,nofollow" />\n<meta name="theme-color" content="#f7eee3" media="(prefers-color-scheme: light)" />\n<meta name="theme-color" content="#0e0716" media="(prefers-color-scheme: dark)" />\n<title>AgentNews · ${T.tagline}</title>\n<style>\n:root { color-scheme:light; --paper:#f7eee3; --paper-2:#fffaf4; --paper-3:#f0e1d1; --rule:#e6d3c0; --rule-2:#cbb19b; --ink:#19101a; --ink-2:#453348; --ink-3:#6d5870; --ink-4:#9d86a0; --accent:#c90f57; --accent-2:#ff6a2a; --ink-blue:#2b2148; --sunset:linear-gradient(112deg,#ff2f7e 0%,#ff6a2a 46%,#ffc14a 100%); --ok:#14794a; --bad:#b3261e; --sans:'Geist',system-ui,-apple-system,'Segoe UI','PingFang SC','Noto Sans SC',sans-serif; --mono:'Geist Mono','Cascadia Mono',Consolas,ui-monospace,monospace; --display:'Anton','Geist',system-ui,sans-serif; --sticker:color-mix(in srgb,var(--ink) 88%,transparent); --r:14px; --r-xs:6px; }\n@font-face { font-family:'Geist'; src:url('/fonts/geist-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }\n@font-face { font-family:'Geist Mono'; src:url('/fonts/geist-mono-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }\n@font-face { font-family:'Anton'; src:url('/fonts/anton-latin.woff2') format('woff2'); font-weight:400; font-style:normal; font-display:swap; }\n@media (prefers-color-scheme: dark) {\n  :root { color-scheme:dark; --paper:#0e0716; --paper-2:#171021; --paper-3:#22162f; --rule:#31213f; --rule-2:#4a345e; --ink:#fff1e8; --ink-2:#d9c6dd; --ink-3:#a68fae; --ink-4:#7a6484; --accent:#ff5c9e; --accent-2:#ffa073; --ink-blue:#8f7bff; --ok:#5ee0a0; --bad:#ff8095; --sticker:rgba(0,0,0,.8); --map-fill:#22162f; --map-stroke:#31213f; }\n  body { background: radial-gradient(72rem 40rem at 108% -12%, rgba(255,47,126,.14), transparent 62%), radial-gradient(60rem 36rem at -8% 4%, rgba(255,140,50,.08), transparent 60%), radial-gradient(circle, rgba(255,241,232,.05) .7px, transparent .9px) 0 0 / 7px 7px, var(--paper); }\n}\n* { box-sizing:border-box; margin:0; padding:0; }\nbody { background: radial-gradient(72rem 40rem at 108% -12%, rgba(255,47,126,.10), transparent 62%), radial-gradient(60rem 36rem at -8% 4%, rgba(255,140,50,.10), transparent 60%), radial-gradient(circle, rgba(25,16,26,.045) .7px, transparent .9px) 0 0 / 7px 7px, var(--paper); color:var(--ink); font:15px/1.55 var(--sans); padding:28px 18px 48px; }\n.wrap { max-width:1200px; margin:0 auto; }\na:focus-visible, button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:4px; }\n.skip { position:absolute; left:-9999px; top:0; padding:8px 14px; background:var(--ink); color:var(--paper); font:600 12px var(--sans); text-decoration:none; border-radius:0 0 var(--r-xs) 0; z-index:20; }\n.skip:focus { left:0; }\nheader { display:flex; align-items:center; justify-content:space-between; gap:18px; flex-wrap:wrap; padding-bottom:16px; border-bottom:1px solid var(--rule-2); }\nh1 { display:flex; align-items:center; gap:12px; font-family:var(--display); font-weight:400; text-transform:uppercase; letter-spacing:.01em; font-size:clamp(26px,3vw,38px); line-height:1.05; }\nh1 b { display:inline-flex; align-items:center; justify-content:center; width:38px; height:38px; flex:none; background:var(--sunset); color:#220914; border:1px solid color-mix(in srgb,var(--ink) 62%,transparent); box-shadow:2px 2px 0 var(--sticker); transform:rotate(-4deg); font-size:19px; padding:0; letter-spacing:0; }\n.sub { font:10px var(--mono); letter-spacing:.05em; color:var(--ink-3); margin-top:7px; }\nnav { display:flex; gap:4px; flex-wrap:wrap; }\nnav a { padding:6px 12px; border:1px solid var(--rule-2); border-radius:999px; background:var(--paper-2); font:500 11px var(--mono); letter-spacing:.06em; text-decoration:none; color:var(--ink-2); transition:background .15s ease,border-color .15s ease,color .15s ease; }\nnav a:hover { background:var(--paper-3); border-color:var(--ink-4); color:var(--ink); }\nnav a.on { background:var(--sunset); color:#220914; border-color:color-mix(in srgb,var(--ink) 52%,transparent); box-shadow:2px 2px 0 var(--sticker); font-weight:600; }\n.lang-sep { font:500 11px var(--mono); color:var(--ink-4); padding:0 2px; align-self:center; }\n.cards { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); grid-auto-rows:1fr; gap:12px; margin:16px 0 12px; }\n.card { padding:14px 16px; border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); display:flex; flex-direction:column; gap:3px; }\n.card h3 { font:10px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--ink-3); }\n.card strong { font:400 26px/1.15 var(--display); letter-spacing:.01em; font-variant-numeric:tabular-nums; }\n.card small { color:var(--ink-3); font:10px var(--mono); }\n.delta { font:10px var(--mono); letter-spacing:.01em; white-space:nowrap; }\n.delta.good { color:var(--ok); }\n.delta.bad { color:var(--bad); }\n.delta.flat { color:var(--ink-4); }\n.chart { display:flex; align-items:flex-end; gap:3px; height:210px; padding:14px 16px 6px; margin:0 0 12px; border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); overflow:hidden; }\n.day { position:relative; flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; min-width:0; padding-bottom:20px; }\n.bar { width:70%; background:var(--sunset); border:1px solid var(--ink); border-bottom:0; }\n.count { font:9px var(--mono); color:var(--ink-3); margin-bottom:2px; white-space:nowrap; }\n.date { position:absolute; bottom:0; left:50%; transform:translateX(-50%); font:9px var(--mono); color:var(--ink-4); white-space:nowrap; }\n.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:12px; margin-top:12px; align-items:stretch; grid-auto-rows:1fr; }\n.grid > .panel { display:flex; flex-direction:column; }\n.grid > .panel > .hours { flex:1; height:auto; min-height:150px; }\n.grid > .panel > .hours.mounted { flex:1; height:auto; min-height:150px; }\n.panel { border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); padding:14px 16px; min-width:0; overflow-x:auto; }\n.panel.wide { grid-column:1 / -1; }\n.panel h2 { position:relative; font:700 15px var(--sans); letter-spacing:-.01em; text-transform:none; color:var(--ink); padding:0 0 9px 14px; border-bottom:1px solid var(--rule); margin-bottom:8px; }\n.panel h2::before { content:''; position:absolute; left:0; top:5px; width:7px; height:7px; border-radius:2px; background:var(--sunset); transform:rotate(45deg); }\n.subhead { font:10px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--ink-3); margin:14px 0 4px; }\ntable.dt { width:100%; border-collapse:collapse; font-size:12.5px; }\n.dt th { font:9.5px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--ink-4); text-align:left; padding:7px 4px 5px; border-bottom:1px solid var(--rule); font-weight:500; }\n.dt td { padding:5px 4px; border-bottom:1px solid color-mix(in srgb,var(--rule) 55%,transparent); vertical-align:top; }\n.dt th.r, .dt td.r { text-align:right; white-space:nowrap; }\n.mono { font-family:var(--mono); font-size:11.5px; font-variant-numeric:tabular-nums; }\n.path { word-break:break-word; }\n.empty { padding:10px 0; color:var(--ink-4); font-size:12px; }\n.mapgrid { display:grid; grid-template-columns:minmax(0,2fr) minmax(240px,1fr); gap:16px; padding-top:10px; align-items:start; }\n.mapwrap { min-width:0; }\n.map-svg { display:block; width:100%; height:auto; }\n.cty { fill:var(--map-fill,#ebdccb); stroke:var(--map-stroke,#d2bba3); stroke-width:.6px; vector-effect:non-scaling-stroke; }\n.cty.lit { fill:var(--accent); stroke:var(--ink); stroke-width:.7px; }\n.cty:hover { stroke:var(--ink); stroke-width:1.2px; }\n.dot { fill:var(--accent); stroke:var(--paper-2); stroke-width:2px; vector-effect:non-scaling-stroke; }\n.maplabel { font:10px var(--mono); color:var(--ink-4); margin-top:6px; }\n.mapside { min-width:0; }\n.device-head { display:flex; gap:22px; padding:10px 0 8px; flex-wrap:wrap; }\n.device-head .big { font-size:26px; margin-right:8px; }\n.device-head .muted { font-size:11px; color:var(--ink-3); margin-right:8px; }\n.split { display:flex; gap:2px; height:12px; background:var(--paper-3); }\n.split .seg { display:block; height:100%; }\n.seg.mobile, .sw.mobile { background:var(--accent); }\n.seg.desktop, .sw.desktop { background:var(--ink-blue); }\n.seg.unknown, .sw.unknown { background:var(--rule-2); }\n.legend { display:flex; gap:14px; flex-wrap:wrap; font:10.5px var(--mono); color:var(--ink-3); padding:7px 0 4px; }\n.legend span { display:inline-flex; align-items:center; gap:5px; }\n.sw { display:inline-block; width:9px; height:9px; }\n.tag { display:inline-block; font:10px var(--mono); padding:1px 6px; border:1px solid var(--rule-2); border-radius:var(--r-xs); color:var(--ink-2); background:var(--paper); margin-right:4px; }\n.tag.mobile { border-color:var(--accent); color:var(--accent); }\n.tag.desktop { border-color:var(--ink-blue); color:var(--ink-blue); }\n.hours { display:flex; align-items:flex-end; gap:2px; height:150px; padding-top:10px; overflow:hidden; }\n.hour { flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; min-width:0; }\n.hbar { width:74%; background:var(--rule-2); border-radius:3px 3px 0 0; }\n.hbar.peak { background:var(--accent); }\n.hlabel { font:8.5px var(--mono); color:var(--ink-4); height:12px; margin-top:3px; }\n.chart.mounted, .hours.mounted { display:block; }\n.chart.mounted { height:210px; padding:14px 16px 6px; }\n.hours.mounted { height:150px; padding:10px 0 0; }\n.chart.mounted canvas, .hours.mounted canvas { display:block; width:100% !important; height:100% !important; }\n.funnel-panel { overflow:visible; }\n.funnel { display:grid; gap:10px; padding-top:8px; }\n.fstep { min-width:0; }\n.frow { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }\n.fname { font:600 12.5px var(--sans); color:var(--ink); }\n.fbar { height:8px; margin:5px 0 3px; border-radius:3px; background:var(--paper-3); overflow:hidden; }\n.fseg { display:block; height:100%; border-radius:3px; background:var(--sunset); }\n.fseg.base { background:var(--ink); }\n.fmeta { font:10px var(--mono); color:var(--ink-4); }\n.panel-note { font:10px/1.6 var(--mono); color:var(--ink-4); margin-top:10px; }\n.heat { display:grid; gap:2px; margin-top:2px; }\n.heat-row { display:grid; grid-template-columns:28px repeat(24,minmax(0,1fr)); gap:2px; align-items:center; }\n.heat-head .htick { font:8px var(--mono); color:var(--ink-4); white-space:nowrap; overflow:hidden; }\n.hday { font:9px var(--mono); color:var(--ink-3); white-space:nowrap; }\n.hcell { display:block; height:14px; border-radius:3px; background:var(--paper-3); }\n.heat-legend { font:9.5px var(--mono); color:var(--ink-4); margin-top:6px; }\nfooter { margin-top:24px; padding-top:12px; border-top:1px solid var(--rule); font:10px/1.7 var(--mono); color:var(--ink-4); }\n@media (max-width:1100px){ .cards{grid-template-columns:repeat(4,minmax(0,1fr))} }\n@media (max-width:820px){ .cards{grid-template-columns:repeat(3,minmax(0,1fr))} }\n@media (max-width:760px){ .mapgrid{grid-template-columns:1fr} .dt td,.dt th{padding-left:3px;padding-right:3px} .grid{grid-auto-rows:auto;align-items:start} .grid > .panel{display:block} .grid > .panel > .hours{flex:none;height:150px;min-height:0} .grid > .panel > .hours.mounted{flex:none;height:150px;min-height:0} }\n@media (max-width:620px){ .cards{grid-template-columns:repeat(2,1fr)} }\n@media (max-width:560px){ body{padding:18px 12px 36px} h1{font-size:23px} h1 b{width:32px;height:32px;font-size:16px} .chart{height:175px;gap:1px;padding:12px 12px 4px} .chart.mounted{height:175px;padding:12px 12px 4px} .hours{height:140px} .hours.mounted{height:140px;padding:10px 0 0} .grid > .panel > .hours{height:140px} .grid > .panel > .hours.mounted{height:140px} .date{display:none} .cards{grid-template-columns:repeat(2,1fr)} .heat-row{grid-template-columns:22px repeat(24,minmax(0,1fr)); gap:1px} .hcell{height:11px} .hday{font-size:8px} }\n</style>\n</head>\n<body>\n<a class="skip" href="#main">${escapeHtml(T.skip)}</a>\n<div class="wrap" id="main" role="main">\n<header>\n  <div>\n    <h1><b aria-hidden="true">A</b> AgentNews · ${T.tagline}</h1>\n    <div class="sub">${escapeHtml(T.sub(rangeLabel, bjDateTime(Date.now())))}</div>\n  </div>\n  <nav aria-label="${escapeHtml(T.rangeLabel)}">\n    <a href="?days=1&amp;lang=${lang}"${report.range.days === 1 ? ' class="on"' : ''}>24h</a>\n    <a href="?days=7&amp;lang=${lang}"${report.range.days === 7 ? ' class="on"' : ''}>7d</a>\n    <a href="?days=30&amp;lang=${lang}"${report.range.days === 30 ? ' class="on"' : ''}>30d</a>\n    <a href="?days=90&amp;lang=${lang}"${report.range.days === 90 ? ' class="on"' : ''}>90d</a>\n    <a href="/stats/subscribers?lang=${lang}">${lang === 'zh' ? '订阅用户' : 'Subscribers'}</a>
    <a href="?days=${report.range.days}&amp;lang=${lang}&amp;format=json">JSON</a>\n    <span class="lang-sep" aria-hidden="true">·</span>\n    <a href="?days=${report.range.days}&amp;lang=zh"${lang === 'zh' ? ' class="on"' : ''} ${lang === 'zh' ? 'aria-current="page"' : ''}>中文</a>\n    <a href="?days=${report.range.days}&amp;lang=en"${lang === 'en' ? ' class="on"' : ''} ${lang === 'en' ? 'aria-current="page"' : ''}>EN</a>\n  </nav>\n</header>\n<div class="cards">\n  ${cards     .map(       (c) =>         `<div class="card"><h3>${escapeHtml(c.k)}</h3><strong>${escapeHtml(c.v)}</strong><small>${escapeHtml(c.s)}</small>${c.d}</div>`,     )     .join('')}\n</div>\n<div class="chart" id="daily-chart" role="img" aria-label="${escapeHtml(T.chartAria)}">${chart}</div>\n${funnelPanel}\n${mapPanel}\n<div class="grid">\n  ${devicePanel}\n  ${hoursPanel}\n</div>\n<div class="grid">\n  ${table(T.kindsTitle, kinds, T.emptyGeneric, ' wide')}\n</div>\n<div class="grid">\n  ${table(T.pagesTitle, pages)}\n  ${table(T.deepTitle, deepRead, T.deepEmpty)}\n</div>\n<div class="grid">\n  ${table(T.entriesTitle, entries, T.emptyGeneric)}\n  ${table(T.exitsTitle, exits, T.emptyGeneric)}\n</div>\n<div class="grid">\n  ${table(T.refsTitle, refs, T.noRefs)}\n  ${table(T.langTitle, languages, T.emptyGeneric)}\n  ${table(T.utmTitle, campaigns, T.noUtm)}\n  ${table(T.searchTitle, searches, T.noSearch)}\n  ${table(T.outTitle, outs, T.noOut)}\n  ${table(T.playTitle, plays, T.noPlay)}\n</div>\n<footer>${T.footer}<br />${T.footer2}</footer>\n</div>\n<script src="/vendor/chart-4.4.7.umd.min.js" defer></script>\n<script>\n(function () {\n  var payload = ${chartPayload};\n  var L = ${JSON.stringify({ views: T.chart.views, sessions: T.chart.sessions, hoursTitle: T.chart.hoursTitle, chartAria: T.chartAria, tooltipViews: T.tooltip.views, tooltipHours: T.tooltip.hours }).replace(/</g, '\\u003c')};\n  function boot() {\n    if (!window.Chart) return;\n    var cs = getComputedStyle(document.documentElement);\n    function token(name, fallback) {\n      var value = cs.getPropertyValue(name).trim();\n      return value || fallback;\n    }\n    var accent = token('--accent', '#c90f57');\n    var ink = token('--ink', '#19101a');\n    var ink2 = token('--ink-2', '#453348');\n    var ink3 = token('--ink-3', '#6d5870');\n    var ink4 = token('--ink-4', '#9d86a0');\n    var rule2 = token('--rule-2', '#cbb19b');\n    var paper2 = token('--paper-2', '#fffaf4');\n    var mono = "'Geist Mono', ui-monospace, SFMono-Regular, Consolas, monospace";\n    Chart.defaults.font.family = mono;\n    Chart.defaults.font.size = 10;\n    Chart.defaults.color = ink3;\n    Chart.defaults.animation = false;\n    function scales(options) {\n      return {\n        x: Object.assign(\n          {\n            grid: { display: false },\n            border: { display: false },\n            ticks: { color: ink4, font: { family: mono, size: 9 }, maxRotation: 0, autoSkip: true, padding: 6 },\n          },\n          options && options.x ? options.x : {},\n        ),\n        y: Object.assign(\n          {\n            beginAtZero: true,\n            grid: { color: 'color-mix(in srgb, ' + rule2 + ' 34%, transparent)', drawTicks: false },\n            border: { display: false },\n            ticks: { color: ink4, font: { family: mono, size: 9 }, padding: 6, precision: 0, maxTicksLimit: 5 },\n          },\n          options && options.y ? options.y : {},\n        ),\n      };\n    }\n    function tooltip(extra) {\n      return Object.assign(\n        {\n          backgroundColor: paper2,\n          titleColor: ink,\n          bodyColor: ink2,\n          borderColor: rule2,\n          borderWidth: 1,\n          padding: 10,\n          cornerRadius: 8,\n          displayColors: true,\n          boxWidth: 8,\n          boxHeight: 8,\n          titleFont: { family: mono, size: 11 },\n          bodyFont: { family: mono, size: 11 },\n        },\n        extra || {},\n      );\n    }\n    function mount(id, aria, config) {\n      var host = document.getElementById(id);\n      if (!host) return;\n      var fallback = host.innerHTML;\n      host.classList.add('mounted');\n      void host.offsetHeight;\n      host.textContent = '';\n      var canvas = document.createElement('canvas');\n      canvas.setAttribute('role', 'img');\n      canvas.setAttribute('aria-label', aria);\n      host.appendChild(canvas);\n      try {\n        new Chart(canvas, config);\n      } catch (err) {\n        host.classList.remove('mounted');\n        host.innerHTML = fallback;\n      }\n    }\n    var daily = payload.daily || [];\n    if (daily.length) {\n      mount('daily-chart', L.chartAria, {\n        type: 'bar',\n        data: {\n          labels: daily.map(function (d) {\n            return d.date.slice(5);\n          }),\n          datasets: [\n            {\n              label: L.views,\n              data: daily.map(function (d) {\n                return d.views;\n              }),\n              backgroundColor: accent,\n              hoverBackgroundColor: accent,\n              borderRadius: 3,\n              borderSkipped: false,\n              maxBarThickness: 24,\n              order: 1,\n            },\n            {\n              type: 'line',\n              label: L.sessions,\n              data: daily.map(function (d) {\n                return d.sessions;\n              }),\n              borderColor: ink,\n              borderWidth: 2,\n              pointRadius: 0,\n              pointHoverRadius: 3,\n              pointBackgroundColor: paper2,\n              pointBorderColor: ink,\n              tension: 0.3,\n              order: 2,\n            },\n          ],\n        },\n        options: {\n          responsive: true,\n          maintainAspectRatio: false,\n          interaction: { mode: 'index', intersect: false },\n          layout: { padding: { top: 4, right: 2, left: 0, bottom: 0 } },\n          plugins: {\n            legend: {\n              position: 'top',\n              align: 'end',\n              labels: {\n                boxWidth: 8,\n                boxHeight: 8,\n                usePointStyle: true,\n                pointStyle: 'rectRounded',\n                color: ink3,\n                padding: 14,\n                font: { family: mono, size: 10 },\n              },\n            },\n            tooltip: tooltip({\n              callbacks: {\n                title: function (items) {\n                  return daily[items[0].dataIndex].date;\n                },\n                label: function (item) {\n                  return item.dataset.label + ' · ' + item.formattedValue;\n                },\n              },\n            }),\n          },\n          scales: scales(),\n        },\n      });\n    }\n    var hours = payload.hours || [];\n    if (hours.length) {\n      var maxHour = Math.max.apply(\n        null,\n        hours.map(function (h) {\n          return h.views;\n        }),\n      );\n      mount('hour-chart', L.hoursTitle, {\n        type: 'bar',\n        data: {\n          labels: hours.map(function (h) {\n            return String(h.hour).padStart(2, '0');\n          }),\n          datasets: [\n            {\n              label: L.views,\n              data: hours.map(function (h) {\n                return h.views;\n              }),\n              backgroundColor: hours.map(function (h) {\n                return maxHour > 0 && h.views === maxHour ? accent : rule2;\n              }),\n              hoverBackgroundColor: accent,\n              borderRadius: 3,\n              borderSkipped: false,\n              maxBarThickness: 18,\n            },\n          ],\n        },\n        options: {\n          responsive: true,\n          maintainAspectRatio: false,\n          interaction: { mode: 'index', intersect: false },\n          layout: { padding: { top: 4, right: 2, left: 0, bottom: 0 } },\n          plugins: {\n            legend: { display: false },\n            tooltip: tooltip({\n              callbacks: {\n                title: function (items) {\n                  return L.tooltipHours(items[0].label);\n                },\n                label: function (item) {\n                  return L.tooltipViews(item.formattedValue);\n                },\n              },\n            }),\n          },\n          scales: scales({\n            x: {\n              ticks: {\n                color: ink4,\n                font: { family: mono, size: 9 },\n                maxRotation: 0,\n                autoSkip: false,\n                padding: 6,\n                callback: function (value, index) {\n                  return index % 3 === 0 ? this.getLabelForValue(value) : '';\n                },\n              },\n            },\n          }),\n        },\n      });\n    }\n  }\n  function start() {\n    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);\n    else boot();\n  }\n  if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(start);\n  else start();\n})();\n</script>\n</body>\n</html>`;
};

type SubRow = { email: string; ts: number; source?: string | null; lang?: string | null; country?: string | null; unsubscribed_at?: number | null };
const SUBS_SQL = 'SELECT email, ts, source, lang, country, unsubscribed_at FROM subscribers ORDER BY ts DESC LIMIT 5000';
const csvCell = (v: unknown): string => `"${String(v ?? '').replace(/"/g, '""')}"`;
const bjIso = (ms: number): string => new Date(ms + BEIJING_OFFSET).toISOString().slice(0, 19).replace('T', ' ');
const renderSubscribers = (rows: SubRow[], lang: Lang, filter: string, q: string): string => {
  const zh = lang === 'zh';
  const T = zh
    ? { title: '订阅用户', back: '← 返回统计', csv: '导出 CSV', email: '邮箱', ts: '订阅时间', source: '来源', lang: '语言', country: '国家', status: '状态', action: '操作', active: '活跃', unsub: '已退订', unsubBtn: '退订', resubBtn: '恢复', del: '删除', confirmDel: '确认删除该订户？', search: '搜索邮箱', all: '全部', fActive: '仅活跃', fUnsub: '仅已退订', apply: '筛选', empty: '没有匹配的订阅用户。', total: '总计', activeN: '活跃', unsubN: '已退订', hint: '退订用户不会收到周报；删除不可恢复。', noTable: 'subscribers 表尚未创建（还没有订阅）。' }
    : { title: 'Subscribers', back: '← Back to stats', csv: 'Export CSV', email: 'Email', ts: 'Subscribed', source: 'Source', lang: 'Lang', country: 'Country', status: 'Status', action: 'Actions', active: 'Active', unsub: 'Unsubscribed', unsubBtn: 'Unsubscribe', resubBtn: 'Resubscribe', del: 'Delete', confirmDel: 'Delete this subscriber?', search: 'Search email', all: 'All', fActive: 'Active only', fUnsub: 'Unsubscribed only', apply: 'Filter', empty: 'No matching subscribers.', total: 'Total', activeN: 'Active', unsubN: 'Unsubscribed', hint: 'Unsubscribed users will not receive the weekly email; deleting is permanent.', noTable: 'The subscribers table has not been created yet (no signups).' };
  const needle = q.trim().toLowerCase();
  const activeN = rows.filter((r) => r.unsubscribed_at == null).length;
  const list = rows.filter((r) => !needle || r.email.toLowerCase().includes(needle)).filter((r) => (filter === 'active' ? r.unsubscribed_at == null : filter === 'unsub' ? r.unsubscribed_at != null : true));
  const body = list
    .map(
      (r) =>
        `<tr><td class="mail">${escapeHtml(r.email)}</td><td>${bjDateTime(r.ts)}</td><td>${escapeHtml(r.source || '—')}</td><td>${escapeHtml(r.lang || '—')}</td><td>${escapeHtml(r.country || '—')}</td><td>${r.unsubscribed_at == null ? `<span class="badge ok">${T.active}</span>` : `<span class="badge off">${T.unsub} · ${bjDateTime(r.unsubscribed_at)}</span>`}</td><td><form method="post" action="/stats/subscribers" class="act"><input type="hidden" name="email" value="${escapeHtml(r.email)}"><input type="hidden" name="lang" value="${lang}"><input type="hidden" name="filter" value="${escapeHtml(filter)}">${r.unsubscribed_at == null ? `<button name="action" value="unsubscribe" class="btn">${T.unsubBtn}</button>` : `<button name="action" value="resubscribe" class="btn">${T.resubBtn}</button>`}<button name="action" value="delete" class="btn danger" onclick="return confirm('${T.confirmDel}')">${T.del}</button></form></td></tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>AgentNews · ${T.title}</title>
<style>
:root { color-scheme: light; --paper:#f7eee3; --paper-2:#fffaf4; --rule:#e6d3c0; --ink:#19101a; --ink-2:#453348; --ink-3:#6b5a66; --accent:#c2410c; --bad:#b42318; --ok:#18794e; }
@media (prefers-color-scheme: dark) { :root { color-scheme: dark; --paper:#0e0716; --paper-2:#1a1024; --rule:#2f2140; --ink:#f6f0ff; --ink-2:#cbb9df; --ink-3:#9c8bb3; --accent:#fb923c; --bad:#f87171; --ok:#4ade80; } }
* { box-sizing: border-box; } body { margin:0; background:var(--paper); color:var(--ink); font:14px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif; } .wrap { max-width:1180px; margin:0 auto; padding:20px 16px 48px; }
header { display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between; margin-bottom:16px; } h1 { margin:0; font-size:20px; } .counts { display:flex; gap:14px; color:var(--ink-2); font-size:12.5px; } .counts b { color:var(--ink); }
.bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:0 0 14px; } input[type=search], select, .btn { font:inherit; font-size:12.5px; color:var(--ink); background:var(--paper-2); border:1px solid var(--rule); border-radius:6px; padding:6px 10px; } input[type=search] { min-width:220px; } .bar a { color:var(--accent); text-decoration:none; font-size:12.5px; } .bar a:hover { text-decoration:underline; } .sp { flex:1; }
.table-wrap { overflow-x:auto; background:var(--paper-2); border:1px solid var(--rule); border-radius:8px; } table { width:100%; border-collapse:collapse; font-size:13px; } th, td { text-align:left; padding:9px 10px; border-bottom:1px solid var(--rule); white-space:nowrap; } th { font-size:11px; letter-spacing:.06em; text-transform:uppercase; color:var(--ink-3); } tr:last-child td { border-bottom:0; } td.mail { font-weight:600; } .badge { display:inline-block; font-size:11px; padding:2px 7px; border-radius:999px; border:1px solid var(--rule); } .badge.ok { color:var(--ok); } .badge.off { color:var(--ink-3); } .act { display:flex; gap:6px; margin:0; } .btn { cursor:pointer; } .btn:hover { border-color:var(--accent); } .btn.danger { color:var(--bad); } .hint, .empty { color:var(--ink-3); font-size:12px; margin:12px 0 0; }
</style>
</head>
<body>
<main class="wrap">
<header>
  <h1>AgentNews · ${T.title}</h1>
  <div class="counts"><span>${T.total} <b>${rows.length}</b></span><span>${T.activeN} <b>${activeN}</b></span><span>${T.unsubN} <b>${rows.length - activeN}</b></span></div>
</header>
<form class="bar" method="get" action="/stats/subscribers">
  <input type="hidden" name="lang" value="${lang}" />
  <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${T.search}" />
  <select name="filter"><option value="all"${filter === 'all' ? ' selected' : ''}>${T.all}</option><option value="active"${filter === 'active' ? ' selected' : ''}>${T.fActive}</option><option value="unsub"${filter === 'unsub' ? ' selected' : ''}>${T.fUnsub}</option></select>
  <button class="btn" type="submit">${T.apply}</button>
  <span class="sp"></span>
  <a href="/stats/subscribers.csv?lang=${lang}">${T.csv}</a>
  <a href="/stats/?lang=${lang}">${T.back}</a>
</form>
<div class="table-wrap">${rows.length ? `<table><thead><tr><th>${T.email}</th><th>${T.ts}</th><th>${T.source}</th><th>${T.lang}</th><th>${T.country}</th><th>${T.status}</th><th>${T.action}</th></tr></thead><tbody>${body || `<tr><td colspan="7" class="empty">${T.empty}</td></tr>`}</tbody></table>` : `<p class="empty" style="padding:16px">${T.noTable}</p>`}</div>
<p class="hint">${T.hint}</p>
</main>
</body>
</html>`;
};
export const onRequestGet = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = ctx;
  const text = (body: string, status: number, extra: Record<string, string> = {}) =>
    new Response(body, { status, headers: { ...HEADERS, 'content-type': 'text/plain; charset=utf-8', ...extra } });
  const auth = await authorized(request, env);
  if (!auth.configured) return text('统计密码尚未设置。请在项目根目录运行：node ops/set-stats-password.mjs', 503);
  if (!auth.ok) return text('Authentication required', 401, { 'www-authenticate': 'Basic realm="AgentNews Stats", charset="UTF-8"' });
  if (!env.DB) return text('D1 未绑定', 503);
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/subscribers') || path.endsWith('/subscribers.csv')) {
    const lang = langFrom(request);
    let rows: SubRow[];
    try {
      rows = ((await env.DB.prepare(SUBS_SQL).all()).results ?? []) as unknown as SubRow[];
    } catch {
      return text(lang === 'zh' ? 'subscribers 表尚未创建（尚无订阅）或查询失败' : 'subscribers table missing or query failed', 500);
    }
    if (path.endsWith('.csv')) {
      const lines = rows.map((r) =>
        [r.email, bjIso(r.ts), r.unsubscribed_at == null ? '' : bjIso(r.unsubscribed_at), r.source || '', r.lang || '', r.country || ''].map(csvCell).join(','),
      );
      const csv = `\uFEFF${['email', 'subscribed_at', 'unsubscribed_at', 'source', 'lang', 'country'].map(csvCell).join(',')}\r\n${lines.join('\r\n')}\r\n`;
      return new Response(csv, {
        status: 200,
        headers: { ...NO_STORE, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="agentnews-subscribers-${bjDate(Date.now())}.csv"` },
      });
    }
    const q = url.searchParams.get('q') || '', filter = ['all', 'active', 'unsub'].includes(url.searchParams.get('filter') || '') ? (url.searchParams.get('filter') as string) : 'all';
    return new Response(renderSubscribers(rows, lang, filter, q), { status: 200, headers: HEADERS });
  }
  if (path !== '/stats') return text('Not found', 404);
  const lang = langFrom(request), days = rangeFrom(request), report = await buildReport(env, days, lang);
  if (url.searchParams.get('format') === 'json') return new Response(JSON.stringify(report, null, 2), { status: 200, headers: JSON_HEADERS });
  return new Response(renderHtml(report, lang), { status: 200, headers: HEADERS });
};
export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = ctx;
  const text = (body: string, status: number, extra: Record<string, string> = {}) =>
    new Response(body, { status, headers: { ...HEADERS, 'content-type': 'text/plain; charset=utf-8', ...extra } });
  const auth = await authorized(request, env);
  if (!auth.configured) return text('统计密码尚未设置。请在项目根目录运行：node ops/set-stats-password.mjs', 503);
  if (!auth.ok) return text('Authentication required', 401, { 'www-authenticate': 'Basic realm="AgentNews Stats", charset="UTF-8"' });
  if (!env.DB) return text('D1 未绑定', 503);
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/subscribers')) return text('Not found', 404);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return text('Bad request', 400);
  }
  const email = String(form.get('email') || '').trim().toLowerCase(), action = String(form.get('action') || '');
  const lang = String(form.get('lang') || '') === 'en' ? 'en' : 'zh', filter = ['all', 'active', 'unsub'].includes(String(form.get('filter') || '')) ? String(form.get('filter')) : 'all';
  if (!email || !['unsubscribe', 'resubscribe', 'delete'].includes(action)) return text('Bad request', 400);
  try {
    if (action === 'delete') await env.DB.prepare('DELETE FROM subscribers WHERE email = ?1').bind(email).run();
    else if (action === 'unsubscribe') await env.DB.prepare('UPDATE subscribers SET unsubscribed_at = COALESCE(unsubscribed_at, ?1) WHERE email = ?2').bind(Date.now(), email).run();
    else await env.DB.prepare('UPDATE subscribers SET unsubscribed_at = NULL WHERE email = ?1').bind(email).run();
  } catch {
    return text('操作失败', 500);
  }
  return new Response(null, { status: 303, headers: { location: `/stats/subscribers?lang=${lang}&filter=${filter}`, ...NO_STORE } });
};
