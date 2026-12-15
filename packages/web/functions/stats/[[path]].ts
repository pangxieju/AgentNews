/**
 * 私有统计看板：/stats/
 *
 * - HTTP Basic Auth 保护，凭据来自 Pages 环境变量 STATS_USER / STATS_PASS 或 D1 stats_auth
 * - 直接读 D1 events 表，不落任何新的埋点
 * - ?days=7|30|90 切换窗口，?format=json 返回同一份数据
 * - 不缓存、不索引、不引用外部资源
 */
import { MAP_H, MAP_W, WORLD } from './_world';

interface Env {
  DB?: D1Database;
  STATS_USER?: string;
  STATS_PASS?: string;
}

const DAY = 86_400_000;
const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
};

const escapeHtml = (value: unknown): string => {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (c) => map[c] ?? c);
};

const safeEqual = (a: string, b: string): boolean => {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  let diff = left.length ^ right.length;
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
};

const authorized = async (request: Request, env: Env): Promise<{ ok: boolean; configured: boolean }> => {
  if (env.STATS_USER && env.STATS_PASS) {
    const header = request.headers.get('authorization') ?? '';
    if (!header.startsWith('Basic ')) return { ok: false, configured: true };
    try {
      const raw = atob(header.slice(6));
      const cut = raw.indexOf(':');
      if (cut < 0) return { ok: false, configured: true };
      const userOk = safeEqual(raw.slice(0, cut), env.STATS_USER);
      const passOk = safeEqual(raw.slice(cut + 1), env.STATS_PASS);
      return { ok: userOk && passOk, configured: true };
    } catch {
      return { ok: false, configured: true };
    }
  }

  if (!env.DB) return { ok: false, configured: false };
  try {
    const stored = await env.DB.prepare('SELECT user, salt, hash FROM stats_auth WHERE id = 1').all();
    const row = stored.results?.[0] as { user?: string; salt?: string; hash?: string } | undefined;
    if (!row?.user || !row.salt || !row.hash) return { ok: false, configured: false };
    const header = request.headers.get('authorization') ?? '';
    if (!header.startsWith('Basic ')) return { ok: false, configured: true };
    const raw = atob(header.slice(6));
    const cut = raw.indexOf(':');
    if (cut < 0) return { ok: false, configured: true };
    const user = raw.slice(0, cut);
    const pass = raw.slice(cut + 1);
    const salt = Uint8Array.from(atob(row.salt), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 25_000, hash: 'SHA-256' },
      key,
      256,
    );
    const hash = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { ok: safeEqual(user, row.user) && safeEqual(hash, row.hash), configured: true };
  } catch {
    return { ok: false, configured: false };
  }
};

const fmt = (n: unknown): string => Number(n ?? 0).toLocaleString('en-US');
const pct = (n: number, d: number): string => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—');
const fmtDuration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (!s) return '0s';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}m${String(r).padStart(2, '0')}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, '0')}m`;
};

const normalizePath = (p: unknown): string => {
  const value = String(p ?? '');
  if (!value) return '(unknown)';
  if (value === '/') return value;
  return value.replace(/\/$/, '');
};

const kindOf = (path: string): string => {
  const s = path.replace(/^\/zh(?=\/|$)/, '') || '/';
  if (s === '/') return '首页';
  if (/^\/agent\//.test(s)) return 'Agent 详情';
  if (s === '/agents') return 'Agent 列表';
  if (/^\/news\//.test(s)) return '新闻详情';
  if (s === '/news') return '新闻列表';
  if (/^\/blog\//.test(s)) return '博客详情';
  if (s === '/blog') return '博客列表';
  if (/^\/podcast\//.test(s)) return '播客详情';
  if (s === '/podcast') return '播客列表';
  if (/^\/video\//.test(s)) return '视频详情';
  if (s === '/video') return '视频列表';
  if (s.startsWith('/compare')) return '对比';
  if (s.startsWith('/top')) return '榜单';
  if (s.startsWith('/bench')) return '基准';
  if (s.startsWith('/usage')) return '价格/用量';
  if (s.startsWith('/best')) return '推荐榜';
  if (s.startsWith('/vs')) return 'VS 对比';
  if (s.startsWith('/data')) return '数据';
  if (s.startsWith('/about')) return '关于';
  return '其他';
};

type Row = Record<string, unknown>;

const query = async (env: Env, sql: string, params: unknown[] = []): Promise<Row[]> => {
  const result = await env.DB!.prepare(sql).bind(...params).all();
  return (result.results ?? []) as Row[];
};

const rangeFrom = (request: Request): number => {
  const raw = Number(new URL(request.url).searchParams.get('days') ?? 7);
  if (!Number.isFinite(raw)) return 7;
  return Math.min(90, Math.max(1, Math.trunc(raw)));
};

type Summary = {
  views: number;
  sessions: number;
  pagesPerSession: number;
  bounced: number;
  bounceRate: number;
  stayMs: number;
  avgDwell: number;
  readRate: number;
  decisionSessions: number;
  decisionRate: number;
  outbound: number;
  compare: number;
  searches: number;
  plays: number;
  subscribes: number;
  visitors: number;
};

const summarize = (
  totalsRows: Row[],
  sessionRows: Row[],
  decisionSessions: number,
  stay: Row | undefined,
  visitors: number,
): Summary => {
  const byEvent: Record<string, number> = {};
  for (const r of totalsRows) byEvent[String(r.event)] = Number(r.n);
  const counts = sessionRows.map((r) => Number(r.c));
  const sessions = counts.length;
  const views = counts.reduce((a, b) => a + b, 0);
  const bounced = counts.filter((c) => c === 1).length;
  const stayMs = Number(stay?.ms ?? 0);
  const segs = Number(stay?.segs ?? 0);
  const full = Number(stay?.full ?? 0);
  return {
    views,
    sessions,
    pagesPerSession: sessions ? views / sessions : 0,
    bounced,
    bounceRate: sessions ? bounced / sessions : 0,
    stayMs,
    avgDwell: views ? stayMs / views : 0,
    readRate: segs ? full / segs : 0,
    decisionSessions,
    decisionRate: sessions ? decisionSessions / sessions : 0,
    outbound: byEvent.out ?? 0,
    compare: byEvent.compare ?? 0,
    searches: byEvent.search ?? 0,
    plays: byEvent.play ?? 0,
    subscribes: byEvent.subscribe ?? 0,
    visitors,
  };
};

type DeviceRow = { d: string; m: string; n: number };
type DeviceSplit = { mobile: number; desktop: number; unknown: number };

const splitDevices = (rows: DeviceRow[]): DeviceSplit => {
  const out: DeviceSplit = { mobile: 0, desktop: 0, unknown: 0 };
  for (const r of rows) {
    if (r.d === 'm' || r.d === 't') out.mobile += r.n;
    else if (r.d === 'd') out.desktop += r.n;
    else out.unknown += r.n;
  }
  return out;
};

const buildReport = async (env: Env, days: number) => {
  const until = Date.now();
  const since = until - days * DAY;
  const prevUntil = since;
  const prevSince = since - days * DAY;
  const cur = [since, until];
  const prev = [prevSince, prevUntil];

  const [
    totalsRows,
    sessionRows,
    decisionRows,
    pageRows,
    stayRows,
    refRows,
    countryRows,
    langRows,
    deviceRows,
    searchRows,
    outRows,
    playRows,
    utmRows,
    entryRows,
    exitRows,
    hourRows,
    visitorRows,
    dailyRows,
    pTotalsRows,
    pSessionRows,
    pDecisionRows,
    pStayRows,
    pDeviceRows,
    pVisitorRows,
  ] = await Promise.all([
    query(env, 'SELECT event, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? GROUP BY event', cur),
    query(env, "SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY session", cur),
    query(env, "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND ts < ? AND event IN ('compare','out')", cur),
    query(env, "SELECT path, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY path", cur),
    query(
      env,
      "SELECT path, COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full FROM events WHERE ts >= ? AND ts < ? AND event = 'stay' GROUP BY path",
      cur,
    ),
    query(
      env,
      "SELECT ref, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? AND event = 'view' AND COALESCE(ref,'') <> '' GROUP BY ref ORDER BY n DESC LIMIT 8",
      cur,
    ),
    query(
      env,
      "SELECT COALESCE(NULLIF(country,''),'??') AS c, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY c ORDER BY views DESC",
      cur,
    ),
    query(
      env,
      "SELECT COALESCE(NULLIF(lang,''),'??') AS l, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY l ORDER BY n DESC",
      cur,
    ),
    query(
      env,
      "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COALESCE(NULLIF(dm,''),'??') AS m, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY d, m ORDER BY n DESC",
      cur,
    ),
    query(
      env,
      "SELECT q, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'search' AND COALESCE(q,'') <> '' GROUP BY q ORDER BY n DESC LIMIT 10",
      cur,
    ),
    query(
      env,
      "SELECT agent, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'out' AND COALESCE(agent,'') <> '' GROUP BY agent ORDER BY n DESC LIMIT 8",
      cur,
    ),
    query(
      env,
      "SELECT COALESCE(NULLIF(path,''),'(unknown)') AS path, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? AND event = 'play' GROUP BY path ORDER BY n DESC LIMIT 8",
      cur,
    ),
    query(
      env,
      "SELECT utm, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND COALESCE(utm,'') <> '' GROUP BY utm ORDER BY n DESC LIMIT 8",
      cur,
    ),
    query(
      env,
      "SELECT path, COUNT(*) AS n FROM events e WHERE event = 'view' AND ts >= ? AND ts < ? AND ts = (SELECT MIN(x.ts) FROM events x WHERE x.session = e.session AND x.event = 'view' AND x.ts >= ? AND x.ts < ?) GROUP BY path ORDER BY n DESC LIMIT 8",
      [...cur, ...cur],
    ),
    query(
      env,
      "SELECT path, COUNT(*) AS n FROM events e WHERE event = 'view' AND ts >= ? AND ts < ? AND ts = (SELECT MAX(x.ts) FROM events x WHERE x.session = e.session AND x.event = 'view' AND x.ts >= ? AND x.ts < ?) GROUP BY path ORDER BY n DESC LIMIT 8",
      [...cur, ...cur],
    ),
    query(
      env,
      "SELECT strftime('%H', ts / 1000, 'unixepoch', '+8 hours') AS h, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY h ORDER BY h",
      cur,
    ),
    query(
      env,
      "SELECT COUNT(DISTINCT vid) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' AND COALESCE(vid,'') <> ''",
      cur,
    ),
    query(
      env,
      "SELECT date(ts / 1000, 'unixepoch', '+8 hours') AS d, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY d ORDER BY d",
      cur,
    ),
    query(env, 'SELECT event, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? GROUP BY event', prev),
    query(env, "SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY session", prev),
    query(env, "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND ts < ? AND event IN ('compare','out')", prev),
    query(
      env,
      "SELECT COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full FROM events WHERE ts >= ? AND ts < ? AND event = 'stay'",
      prev,
    ),
    query(
      env,
      "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COALESCE(NULLIF(dm,''),'??') AS m, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY d, m ORDER BY n DESC",
      prev,
    ),
    query(
      env,
      "SELECT COUNT(DISTINCT vid) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' AND COALESCE(vid,'') <> ''",
      prev,
    ),
  ]);

  const stayMap = new Map<string, { ms: number; segs: number; full: number }>();
  let totalStayMs = 0;
  let totalSegs = 0;
  let totalFull = 0;
  for (const r of stayRows) {
    const p = normalizePath(r.path);
    const ms = Number(r.ms);
    const segs = Number(r.segs);
    const full = Number(r.full);
    totalStayMs += ms;
    totalSegs += segs;
    totalFull += full;
    const hit = stayMap.get(p);
    if (hit) {
      hit.ms += ms;
      hit.segs += segs;
      hit.full += full;
    } else {
      stayMap.set(p, { ms, segs, full });
    }
  }
  const stayAgg = { ms: totalStayMs, segs: totalSegs, full: totalFull };

  const curSummary = summarize(totalsRows, sessionRows, Number(decisionRows[0]?.n ?? 0), stayAgg, Number(visitorRows[0]?.n ?? 0));
  const prevSummary = summarize(
    pTotalsRows,
    pSessionRows,
    Number(pDecisionRows[0]?.n ?? 0),
    pStayRows[0],
    Number(pVisitorRows[0]?.n ?? 0),
  );

  const dailyMap = new Map<string, { views: number; sessions: number }>();
  for (const r of dailyRows) {
    dailyMap.set(String(r.d), { views: Number(r.views), sessions: Number(r.sessions) });
  }
  const daily: { date: string; views: number; sessions: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * DAY + 8 * 3_600_000).toISOString().slice(0, 10);
    const hit = dailyMap.get(date);
    daily.push({ date, views: hit?.views ?? 0, sessions: hit?.sessions ?? 0 });
  }

  const pageMap = new Map<string, number>();
  for (const r of pageRows) {
    const p = normalizePath(r.path);
    pageMap.set(p, (pageMap.get(p) ?? 0) + Number(r.n));
  }

  const pages = [...pageMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([path, views]) => {
      const s = stayMap.get(path);
      return {
        path,
        views,
        avgDwell: s ? s.ms / views : 0,
        readRate: s?.segs ? s.full / s.segs : 0,
      };
    });

  const deepRead = [...pageMap.entries()]
    .map(([path, views]) => {
      const s = stayMap.get(path);
      return { path, views, totalMs: s?.ms ?? 0, avgDwell: s && views ? s.ms / views : 0 };
    })
    .filter((p) => p.totalMs > 0)
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 8);

  const kindMap = new Map<string, { kind: string; views: number; ms: number; segs: number; full: number }>();
  for (const [p, views] of pageMap) {
    const kind = kindOf(p);
    const hit = kindMap.get(kind) ?? { kind, views: 0, ms: 0, segs: 0, full: 0 };
    hit.views += views;
    kindMap.set(kind, hit);
  }
  for (const [p, s] of stayMap) {
    const kind = kindOf(p);
    const hit = kindMap.get(kind) ?? { kind, views: 0, ms: 0, segs: 0, full: 0 };
    hit.ms += s.ms;
    hit.segs += s.segs;
    hit.full += s.full;
    kindMap.set(kind, hit);
  }
  const kinds = [...kindMap.values()]
    .filter((k) => k.views > 0)
    .map((k) => ({ ...k, avgDwell: k.ms / k.views, readRate: k.segs ? k.full / k.segs : 0 }))
    .sort((a, b) => b.views - a.views);

  const deviceCur: DeviceRow[] = deviceRows.map((r) => ({ d: String(r.d), m: String(r.m), n: Number(r.n) }));
  const devicePrev: DeviceRow[] = pDeviceRows.map((r) => ({ d: String(r.d), m: String(r.m), n: Number(r.n) }));
  const curSplit = splitDevices(deviceCur);
  const prevSplit = splitDevices(devicePrev);
  const curKnown = curSplit.mobile + curSplit.desktop;
  const prevKnown = prevSplit.mobile + prevSplit.desktop;
  const curMobileShare = curKnown ? curSplit.mobile / curKnown : 0;
  const prevMobileShare = prevKnown ? prevSplit.mobile / prevKnown : 0;

  const devName: Record<string, string> = { m: '手机', t: '平板', d: '桌面', '??': '未知' };
  const typeOf = (d: string): 'mobile' | 'desktop' | 'unknown' =>
    d === 'm' || d === 't' ? 'mobile' : d === 'd' ? 'desktop' : 'unknown';
  const modelLabel = (d: string, m: string): string => {
    if (!m || m === '??') {
      return d === '??' ? '未知设备' : `${devName[d] ?? d}（未识别型号）`;
    }
    if (d === 'd') return m === 'Mac' ? 'macOS' : m === 'Windows' ? 'Windows' : m === 'Linux' ? 'Linux 桌面' : m;
    return m;
  };
  const modelMap = new Map<string, { key: string; type: string; label: string; views: number; prev: number }>();
  for (const r of deviceCur) {
    const key = `${r.d}|${r.m}`;
    const hit = modelMap.get(key) ?? { key, type: typeOf(r.d), label: modelLabel(r.d, r.m), views: 0, prev: 0 };
    hit.views += r.n;
    modelMap.set(key, hit);
  }
  for (const r of devicePrev) {
    const key = `${r.d}|${r.m}`;
    const hit = modelMap.get(key) ?? { key, type: typeOf(r.d), label: modelLabel(r.d, r.m), views: 0, prev: 0 };
    hit.prev += r.n;
    modelMap.set(key, hit);
  }
  const models = [...modelMap.values()]
    .map((m) => {
      const share = curSummary.views ? m.views / curSummary.views : 0;
      const prevShare = prevSummary.views ? m.prev / prevSummary.views : null;
      return {
        ...m,
        share,
        prevShare,
        deltaPp: prevShare === null ? null : (share - prevShare) * 100,
      };
    })
    .sort((a, b) => b.views - a.views)
    .slice(0, 12);

  const countries = countryRows.map((r) => ({
    country: String(r.c),
    views: Number(r.views),
    sessions: Number(r.sessions),
  }));

  const hours = Array.from({ length: 24 }, (_, h) => {
    const key = String(h).padStart(2, '0');
    const hit = hourRows.find((r) => String(r.h) === key);
    return { hour: key, views: Number(hit?.n ?? 0) };
  });

  const entryPages = entryRows.map((r) => ({ path: normalizePath(r.path), n: Number(r.n) }));
  const exitPages = exitRows.map((r) => ({ path: normalizePath(r.path), n: Number(r.n) }));

  return {
    range: { days, since: new Date(since).toISOString(), until: new Date(until).toISOString() },
    totals: curSummary,
    prev: prevSummary,
    daily,
    pages,
    deepRead,
    kinds,
    referrers: refRows.map((r) => ({ host: String(r.ref), views: Number(r.n), sessions: Number(r.sessions) })),
    countries,
    languages: langRows.map((r) => ({ lang: String(r.l), views: Number(r.n) })),
    devices: deviceCur.map((r) => ({ device: r.d, model: r.m, views: r.n })),
    deviceSplit: {
      mobile: curSplit.mobile,
      desktop: curSplit.desktop,
      unknown: curSplit.unknown,
      mobileShare: curMobileShare,
      desktopShare: curKnown ? curSplit.desktop / curKnown : 0,
      prevMobileShare,
      deltaPp: prevKnown ? (curMobileShare - prevMobileShare) * 100 : null,
    },
    deviceModels: models,
    entryPages,
    exitPages,
    hours,
    searches: searchRows.map((r) => ({ query: String(r.q), selections: Number(r.n) })),
    outboundAgents: outRows.map((r) => ({ agent: String(r.agent), clicks: Number(r.n) })),
    plays: playRows.map((r) => ({ path: normalizePath(r.path), plays: Number(r.n), sessions: Number(r.sessions) })),
    campaigns: utmRows.map((r) => ({ utm: String(r.utm), views: Number(r.n) })),
  };
};

type Report = Awaited<ReturnType<typeof buildReport>>;

const regionNames = (() => {
  try {
    const DN = (
      Intl as unknown as {
        DisplayNames?: new (locales: string[], opts: { type: string }) => { of: (code: string) => string | undefined };
      }
    ).DisplayNames;
    return DN ? new DN(['zh-CN'], { type: 'region' }) : null;
  } catch {
    return null;
  }
})();
const countryName = (code: string): string => {
  if (code === '??') return '未知';
  try {
    return regionNames?.of(code) || code;
  } catch {
    return code;
  }
};

const deltaSpan = (value: number | null, unit: 'rel' | 'pp', invert = false): string => {
  if (value === null || !Number.isFinite(value)) return '<span class="delta flat">较上期 —</span>';
  if (Math.abs(value) < 0.05) return '<span class="delta flat">→ 持平</span>';
  const up = value > 0;
  const good = invert ? !up : up;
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
    ? `<table class="dt"><thead><tr>${cols
        .map((c) => `<th scope="col"${c.r ? ' class="r"' : ''}>${escapeHtml(c.label)}</th>`)
        .join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((cell, i) => `<td${cols[i]?.r ? ' class="r"' : ''}>${cell}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '';

const listRows = (rows: { label: string; value: string }[]): string => {
  if (!rows.length) return '';
  return `<table class="dt"><tbody>${rows
    .map((r) => `<tr><td>${escapeHtml(r.label)}</td><td class="r">${escapeHtml(r.value)}</td></tr>`)
    .join('')}</tbody></table>`;
};

const renderMap = (report: Report): string => {
  const { countries } = report;
  const data = new Map(countries.filter((c) => c.country.length === 2).map((c) => [c.country, c]));
  const maxSessions = Math.max(...countries.map((c) => c.sessions), 1);
  const worldById = new Map(WORLD.map((c) => [c.id, c]));
  const paths = WORLD.map((c) => {
    const d = data.get(c.id);
    const op = d ? Math.min(0.95, 0.22 + 0.73 * Math.sqrt(d.sessions / maxSessions)) : 0;
    const title = d
      ? `<title>${escapeHtml(countryName(c.id))} · ${fmt(d.views)} 浏览 · ${fmt(d.sessions)} 会话</title>`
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
      return `<circle cx="${pos[0]}" cy="${pos[1]}" r="${r.toFixed(0)}" class="dot"><title>${escapeHtml(countryName(c.country))} · ${fmt(c.views)} 浏览 · ${fmt(c.sessions)} 会话</title></circle>`;
    })
    .join('');
  return `<svg class="map-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="访问来源世界地图，有流量的国家/地区高亮">${paths}${dots}</svg>`;
};

const renderHtml = (report: Report): string => {
  const { totals, prev, daily } = report;
  const max = Math.max(...daily.map((d) => d.views), 1);
  const rangeLabel = `${report.range.since.slice(0, 10)} → ${report.range.until.slice(0, 10)}`;
  const activeDays = daily.filter((d) => d.views > 0).length;

  const cards: { k: string; v: string; s: string; d: string }[] = [
    {
      k: '页面浏览',
      v: fmt(totals.views),
      s: `近 ${totals.sessions} 个会话`,
      d: deltaSpan(relDelta(totals.views, prev.views), 'rel'),
    },
    {
      k: '独立访客',
      v: fmt(totals.visitors),
      s: `${activeDays} / ${report.range.days} 天有访问`,
      d: deltaSpan(relDelta(totals.visitors, prev.visitors), 'rel'),
    },
    {
      k: '会话',
      v: fmt(totals.sessions),
      s: `人均 ${totals.pagesPerSession.toFixed(2)} 页`,
      d: deltaSpan(relDelta(totals.sessions, prev.sessions), 'rel'),
    },
    {
      k: '平均停留',
      v: fmtDuration(totals.avgDwell),
      s: '每次页面浏览',
      d: deltaSpan(relDelta(totals.avgDwell, prev.avgDwell), 'rel'),
    },
    {
      k: '读完率',
      v: totals.readRate ? pct(totals.readRate, 1) : '—',
      s: '滚动 ≥ 75% 的页面',
      d: deltaSpan(ppDelta(totals.readRate, prev.readRate), 'pp'),
    },
    {
      k: '单页会话',
      v: pct(totals.bounced, totals.sessions),
      s: `${fmt(totals.bounced)} / ${fmt(totals.sessions)}`,
      d: deltaSpan(ppDelta(totals.bounceRate, prev.bounceRate), 'pp', true),
    },
    {
      k: '决策会话',
      v: fmt(totals.decisionSessions),
      s: `决策率 ${pct(totals.decisionSessions, totals.sessions)}`,
      d: deltaSpan(relDelta(totals.decisionSessions, prev.decisionSessions), 'rel'),
    },
    {
      k: '外链点击',
      v: fmt(totals.outbound),
      s: `对比 ${fmt(totals.compare)} 次`,
      d: deltaSpan(relDelta(totals.outbound, prev.outbound), 'rel'),
    },
    {
      k: '站内播放',
      v: fmt(totals.plays),
      s: '播客 + 视频',
      d: deltaSpan(relDelta(totals.plays, prev.plays), 'rel'),
    },
    {
      k: '搜索选中',
      v: fmt(totals.searches),
      s: `订阅 ${fmt(totals.subscribes)}`,
      d: deltaSpan(relDelta(totals.searches, prev.searches), 'rel'),
    },
  ];

  const chart = daily
    .map((d, i) => {
      const h = d.views ? Math.max(3, Math.round((d.views / max) * 100)) : 1;
      const step = Math.ceil(daily.length / 18);
      const showDate = i % step === 0;
      const showCount = daily.length <= 31 || d.views === max;
      return `<div class="day" title="${escapeHtml(d.date)} · ${d.views} 次 · ${d.sessions} 会话">
        <span class="bar" style="height:${h}%"></span>
        <span class="count">${showCount && d.views ? d.views : ''}</span>
        <span class="date">${showDate ? escapeHtml(d.date.slice(5)) : ''}</span>
      </div>`;
    })
    .join('');

  const pageRows = report.pages.map((p) => [
    `<span class="path">${escapeHtml(p.path)}</span>`,
    `<span class="mono">${fmt(p.views)}</span>`,
    `<span class="mono">${p.avgDwell ? fmtDuration(p.avgDwell) : '—'}</span>`,
    `<span class="mono">${p.readRate ? pct(p.readRate, 1) : '—'}</span>`,
  ]);
  const pages = dataTable(
    [{ label: '页面' }, { label: '浏览', r: true }, { label: '平均停留', r: true }, { label: '读完率', r: true }],
    pageRows,
  );

  const deepRows = report.deepRead.map((p) => [
    `<span class="path">${escapeHtml(p.path)}</span>`,
    `<span class="mono">${fmtDuration(p.totalMs)}</span>`,
    `<span class="mono">${fmtDuration(p.avgDwell)}</span>`,
    `<span class="mono">${fmt(p.views)}</span>`,
  ]);
  const deepRead = dataTable(
    [{ label: '页面' }, { label: '总停留', r: true }, { label: '平均', r: true }, { label: '浏览', r: true }],
    deepRows,
  );

  const kindRows = report.kinds.map((k) => [
    escapeHtml(k.kind),
    `<span class="mono">${fmt(k.views)}</span>`,
    `<span class="mono">${k.avgDwell ? fmtDuration(k.avgDwell) : '—'}</span>`,
    `<span class="mono">${k.readRate ? pct(k.readRate, 1) : '—'}</span>`,
  ]);
  const kinds = dataTable(
    [{ label: '内容类型' }, { label: '浏览', r: true }, { label: '平均停留', r: true }, { label: '读完率', r: true }],
    kindRows,
  );

  const entryRows = report.entryPages.map((p) => [`<span class="path">${escapeHtml(p.path)}</span>`, fmt(p.n)]);
  const entries = dataTable([{ label: '首屏入口页' }, { label: '会话', r: true }], entryRows);
  const exitRows = report.exitPages.map((p) => [`<span class="path">${escapeHtml(p.path)}</span>`, fmt(p.n)]);
  const exits = dataTable([{ label: '最后离开页' }, { label: '会话', r: true }], exitRows);

  const split = report.deviceSplit;
  const splitTotal = Math.max(split.mobile + split.desktop, 1);
  const mobilePct = (split.mobile / splitTotal) * 100;
  const desktopPct = 100 - mobilePct;
  const splitBar = `<div class="device-head">
      <div><span class="big mono">${split.mobile + split.desktop ? `${((split.mobile / splitTotal) * 100).toFixed(0)}%` : '—'}</span><span class="muted">移动端</span>${deltaSpan(split.deltaPp, 'pp')}</div>
      <div><span class="big mono">${split.mobile + split.desktop ? `${((split.desktop / splitTotal) * 100).toFixed(0)}%` : '—'}</span><span class="muted">电脑端</span></div>
    </div>
    <div class="split" role="img" aria-label="移动端 ${mobilePct.toFixed(0)}%，电脑端 ${desktopPct.toFixed(0)}%">
      <span class="seg mobile" style="width:${mobilePct}%"></span>
      <span class="seg desktop" style="width:${desktopPct}%"></span>
    </div>
    <div class="legend"><span><i class="sw mobile"></i>手机 / 平板 ${fmt(split.mobile)}</span><span><i class="sw desktop"></i>电脑 ${fmt(split.desktop)}</span>${split.unknown ? `<span><i class="sw unknown"></i>未知 ${fmt(split.unknown)}</span>` : ''}</div>`;

  const typeName: Record<string, string> = { mobile: '移动', desktop: '电脑', unknown: '未知' };
  const modelRows = report.deviceModels.map((m) => [
    `<span class="tag ${m.type}">${typeName[m.type]}</span> ${escapeHtml(m.label)}`,
    `<span class="mono">${fmt(m.views)}</span>`,
    `<span class="mono">${pct(m.share, 1)}</span>`,
    `<span class="mono">${deltaSpan(m.deltaPp === null ? null : m.deltaPp, 'pp')}</span>`,
  ]);
  const models = dataTable(
    [{ label: '设备 / 型号' }, { label: '浏览', r: true }, { label: '占比', r: true }, { label: '环比', r: true }],
    modelRows,
  );

  const countryRows = report.countries.slice(0, 12).map((c) => {
    const share = totals.views ? c.views / totals.views : 0;
    return [
      `<span class="flag">${escapeHtml(countryName(c.country))}</span>`,
      `<span class="mono">${fmt(c.sessions)}</span>`,
      `<span class="mono">${fmt(c.views)}</span>`,
      `<span class="mono">${pct(share, 1)}</span>`,
    ];
  });
  const countryTable = dataTable(
    [{ label: '国家 / 地区' }, { label: '会话', r: true }, { label: '浏览', r: true }, { label: '占比', r: true }],
    countryRows,
  );

  const maxHour = Math.max(...report.hours.map((h) => h.views), 1);
  const hourBars = report.hours
    .map((h) => {
      const height = h.views ? Math.max(4, Math.round((h.views / maxHour) * 100)) : 1;
      const peak = h.views === maxHour && h.views > 0;
      return `<div class="hour" title="${h.hour}:00–${h.hour}:59（北京时间）· ${h.views} 次浏览">
        <span class="hbar${peak ? ' peak' : ''}" style="height:${height}%"></span>
        <span class="hlabel">${Number(h.hour) % 6 === 0 ? Number(h.hour) : ''}</span>
      </div>`;
    })
    .join('');

  const chartPayload = JSON.stringify({
    daily: daily.map((d) => ({ date: d.date, views: d.views, sessions: d.sessions })),
    hours: report.hours.map((h) => ({ hour: Number(h.hour), views: h.views })),
  }).replace(/</g, '\\u003c');

  const refs = listRows(report.referrers.map((r) => ({ label: r.host, value: `${fmt(r.sessions)} 会话 · ${fmt(r.views)} 浏览` })));
  const languages = listRows(
    report.languages.map((r) => ({
      label: r.lang === 'zh' ? '中文' : r.lang === 'en' ? 'English' : '未知',
      value: fmt(r.views),
    })),
  );
  const campaigns = listRows(report.campaigns.map((r) => ({ label: r.utm, value: `${fmt(r.views)} 浏览` })));
  const searches = listRows(report.searches.map((r) => ({ label: r.query, value: `${fmt(r.selections)} 选中` })));
  const outs = listRows(report.outboundAgents.map((r) => ({ label: r.agent, value: `${fmt(r.clicks)} 点击` })));
  const plays = listRows(report.plays.map((r) => ({ label: r.path, value: `${fmt(r.plays)} 次` })));

  const mapPanel = `<section class="panel wide map-panel">
    <h2>国家 / 地区分布</h2>
    <div class="mapgrid">
      <div class="mapwrap">${renderMap(report)}<div class="maplabel">颜色越深 = 会话越多${report.countries.length ? ` · 共 ${report.countries.length} 个地区` : ''}</div></div>
      <div class="mapside">${countryTable || '<p class="empty">暂无数据</p>'}</div>
    </div>
  </section>`;

  const devicePanel = `<section class="panel">
    <h2>设备：移动端 vs 电脑端</h2>
    ${split.mobile + split.desktop + split.unknown > 0 ? splitBar : '<p class="empty">暂无设备数据</p>'}
    <div class="subhead">设备型号占比 · 环比上期</div>
    ${models || '<p class="empty">暂无型号数据</p>'}
  </section>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<meta name="theme-color" content="#f7eee3" />
<title>AgentNews · 私有统计</title>
<style>
:root { color-scheme:light; --paper:#f7eee3; --paper-2:#fffaf4; --paper-3:#f0e1d1; --rule:#e6d3c0; --rule-2:#cbb19b; --ink:#19101a; --ink-2:#453348; --ink-3:#6d5870; --ink-4:#9d86a0; --accent:#c90f57; --accent-2:#ff6a2a; --ink-blue:#2b2148; --sunset:linear-gradient(112deg,#ff2f7e 0%,#ff6a2a 46%,#ffc14a 100%); --ok:#14794a; --bad:#b3261e; --sans:'Geist',system-ui,-apple-system,'Segoe UI','PingFang SC','Noto Sans SC',sans-serif; --mono:'Geist Mono','Cascadia Mono',Consolas,ui-monospace,monospace; --display:'Anton','Geist',system-ui,sans-serif; --sticker:color-mix(in srgb,var(--ink) 88%,transparent); --r:14px; --r-xs:6px; }
@font-face { font-family:'Geist'; src:url('/fonts/geist-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }
@font-face { font-family:'Geist Mono'; src:url('/fonts/geist-mono-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }
@font-face { font-family:'Anton'; src:url('/fonts/anton-latin.woff2') format('woff2'); font-weight:400; font-style:normal; font-display:swap; }
* { box-sizing:border-box; margin:0; padding:0; }
body { background: radial-gradient(72rem 40rem at 108% -12%, rgba(255,47,126,.10), transparent 62%), radial-gradient(60rem 36rem at -8% 4%, rgba(255,140,50,.10), transparent 60%), radial-gradient(circle, rgba(25,16,26,.045) .7px, transparent .9px) 0 0 / 7px 7px, var(--paper); color:var(--ink); font:15px/1.55 var(--sans); padding:28px 18px 48px; }
.wrap { max-width:1200px; margin:0 auto; }
a:focus-visible, button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:4px; }
.skip { position:absolute; left:-9999px; top:0; padding:8px 14px; background:var(--ink); color:var(--paper); font:600 12px var(--sans); text-decoration:none; border-radius:0 0 var(--r-xs) 0; z-index:20; }
.skip:focus { left:0; }
header { display:flex; align-items:center; justify-content:space-between; gap:18px; flex-wrap:wrap; padding-bottom:16px; border-bottom:1px solid var(--rule-2); }
h1 { display:flex; align-items:center; gap:12px; font-family:var(--display); font-weight:400; text-transform:uppercase; letter-spacing:.01em; font-size:clamp(26px,3vw,38px); line-height:1.05; }
h1 b { display:inline-flex; align-items:center; justify-content:center; width:38px; height:38px; flex:none; background:var(--sunset); color:#220914; border:1px solid color-mix(in srgb,var(--ink) 62%,transparent); box-shadow:2px 2px 0 var(--sticker); transform:rotate(-4deg); font-size:19px; padding:0; letter-spacing:0; }
.sub { font:10px var(--mono); letter-spacing:.05em; color:var(--ink-3); margin-top:7px; }
nav { display:flex; gap:4px; flex-wrap:wrap; }
nav a { padding:6px 12px; border:1px solid var(--rule-2); border-radius:999px; background:var(--paper-2); font:500 11px var(--mono); letter-spacing:.06em; text-decoration:none; color:var(--ink-2); transition:background .15s ease,border-color .15s ease,color .15s ease; }
nav a:hover { background:var(--paper-3); border-color:var(--ink-4); color:var(--ink); }
nav a.on { background:var(--sunset); color:#220914; border-color:color-mix(in srgb,var(--ink) 52%,transparent); box-shadow:2px 2px 0 var(--sticker); font-weight:600; }
.cards { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); grid-auto-rows:1fr; gap:12px; margin:16px 0 12px; }
.card { padding:14px 16px; border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); display:flex; flex-direction:column; gap:3px; }
.card h3 { font:10px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--ink-3); }
.card strong { font:400 26px/1.15 var(--display); letter-spacing:.01em; font-variant-numeric:tabular-nums; }
.card small { color:var(--ink-3); font:10px var(--mono); }
.delta { font:10px var(--mono); letter-spacing:.01em; white-space:nowrap; }
.delta.good { color:var(--ok); }
.delta.bad { color:var(--bad); }
.delta.flat { color:var(--ink-4); }
.chart { display:flex; align-items:flex-end; gap:3px; height:210px; padding:14px 16px 6px; margin:0 0 12px; border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); overflow:hidden; }
.day { position:relative; flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; min-width:0; }
.bar { width:70%; background:var(--sunset); border:1px solid var(--ink); border-bottom:0; }
.count { font:9px var(--mono); color:var(--ink-3); margin-bottom:2px; }
.date { font:9px var(--mono); color:var(--ink-4); margin-top:4px; white-space:nowrap; transform:rotate(-45deg); transform-origin:top left; height:26px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:12px; margin-top:12px; align-items:stretch; grid-auto-rows:1fr; }
.grid > .panel { display:flex; flex-direction:column; }
.grid > .panel > .hours { flex:1; height:auto; min-height:150px; }
.grid > .panel > .hours.mounted { flex:1; height:auto; min-height:150px; }
.panel { border:1px solid var(--rule); border-radius:var(--r); background:var(--paper-2); padding:14px 16px; min-width:0; overflow-x:auto; }
.panel.wide { grid-column:1 / -1; }
.panel h2 { position:relative; font:700 15px var(--sans); letter-spacing:-.01em; text-transform:none; color:var(--ink); padding:0 0 9px 14px; border-bottom:1px solid var(--rule); margin-bottom:8px; }
.panel h2::before { content:''; position:absolute; left:0; top:5px; width:7px; height:7px; border-radius:2px; background:var(--sunset); transform:rotate(45deg); }
.subhead { font:10px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--ink-3); margin:14px 0 4px; }
table.dt { width:100%; border-collapse:collapse; font-size:12.5px; }
.dt th { font:9.5px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--ink-4); text-align:left; padding:7px 4px 5px; border-bottom:1px solid var(--rule); font-weight:500; }
.dt td { padding:5px 4px; border-bottom:1px solid color-mix(in srgb,var(--rule) 55%,transparent); vertical-align:top; }
.dt th.r, .dt td.r { text-align:right; white-space:nowrap; }
.mono { font-family:var(--mono); font-size:11.5px; font-variant-numeric:tabular-nums; }
.path { word-break:break-word; }
.empty { padding:10px 0; color:var(--ink-4); font-size:12px; }
.mapgrid { display:grid; grid-template-columns:minmax(0,2fr) minmax(240px,1fr); gap:16px; padding-top:10px; align-items:start; }
.mapwrap { min-width:0; }
.map-svg { display:block; width:100%; height:auto; }
.cty { fill:#ebdccb; stroke:#d2bba3; stroke-width:.6px; vector-effect:non-scaling-stroke; }
.cty.lit { fill:var(--accent); stroke:var(--ink); stroke-width:.7px; }
.cty:hover { stroke:var(--ink); stroke-width:1.2px; }
.dot { fill:var(--accent); stroke:var(--paper-2); stroke-width:2px; vector-effect:non-scaling-stroke; }
.maplabel { font:10px var(--mono); color:var(--ink-4); margin-top:6px; }
.mapside { min-width:0; }
.device-head { display:flex; gap:22px; padding:10px 0 8px; flex-wrap:wrap; }
.device-head .big { font-size:26px; margin-right:8px; }
.device-head .muted { font-size:11px; color:var(--ink-3); margin-right:8px; }
.split { display:flex; gap:2px; height:12px; background:var(--paper-3); }
.split .seg { display:block; height:100%; }
.seg.mobile, .sw.mobile { background:var(--accent); }
.seg.desktop, .sw.desktop { background:var(--ink-blue); }
.seg.unknown, .sw.unknown { background:var(--rule-2); }
.legend { display:flex; gap:14px; flex-wrap:wrap; font:10.5px var(--mono); color:var(--ink-3); padding:7px 0 4px; }
.legend span { display:inline-flex; align-items:center; gap:5px; }
.sw { display:inline-block; width:9px; height:9px; }
.tag { display:inline-block; font:10px var(--mono); padding:1px 6px; border:1px solid var(--rule-2); border-radius:var(--r-xs); color:var(--ink-2); background:var(--paper); margin-right:4px; }
.tag.mobile { border-color:var(--accent); color:var(--accent); }
.tag.desktop { border-color:var(--ink-blue); color:var(--ink-blue); }
.hours { display:flex; align-items:flex-end; gap:2px; height:150px; padding-top:10px; overflow:hidden; }
.hour { flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; min-width:0; }
.hbar { width:74%; background:var(--rule-2); border-radius:3px 3px 0 0; }
.hbar.peak { background:var(--accent); }
.hlabel { font:8.5px var(--mono); color:var(--ink-4); height:12px; margin-top:3px; }
.chart.mounted, .hours.mounted { display:block; }
.chart.mounted { height:210px; padding:14px 16px 6px; }
.hours.mounted { height:150px; padding:10px 0 0; }
.chart.mounted canvas, .hours.mounted canvas { display:block; width:100% !important; height:100% !important; }
footer { margin-top:24px; padding-top:12px; border-top:1px solid var(--rule); font:10px/1.7 var(--mono); color:var(--ink-4); }
@media (max-width:760px){ .mapgrid{grid-template-columns:1fr} .dt td,.dt th{padding-left:3px;padding-right:3px} .grid{grid-auto-rows:auto;align-items:start} .grid > .panel{display:block} .grid > .panel > .hours{flex:none;height:150px;min-height:0} .grid > .panel > .hours.mounted{flex:none;height:150px;min-height:0} }
@media (max-width:620px){ .cards{grid-template-columns:repeat(2,1fr)} }
@media (max-width:560px){ body{padding:18px 12px 36px} h1{font-size:23px} h1 b{width:32px;height:32px;font-size:16px} .chart{height:175px;gap:1px;padding:12px 12px 4px} .chart.mounted{height:175px;padding:12px 12px 4px} .hours{height:140px} .hours.mounted{height:140px;padding:10px 0 0} .grid > .panel > .hours{height:140px} .grid > .panel > .hours.mounted{height:140px} .date{display:none} .cards{grid-template-columns:repeat(2,1fr)} }
</style>
</head>
<body>
<a class="skip" href="#main">跳到主要内容</a>
<div class="wrap" id="main" role="main">
<header>
  <div>
    <h1><b aria-hidden="true">A</b> AgentNews · 私有统计</h1>
    <div class="sub">${escapeHtml(rangeLabel)} · 按北京时间分日 · 环比为等长上一周期 · 生成于 ${escapeHtml(new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' '))}（北京时间）</div>
  </div>
  <nav aria-label="统计时间范围">
    <a href="?days=1"${report.range.days === 1 ? ' class="on"' : ''}>24h</a>
    <a href="?days=7"${report.range.days === 7 ? ' class="on"' : ''}>7d</a>
    <a href="?days=30"${report.range.days === 30 ? ' class="on"' : ''}>30d</a>
    <a href="?days=90"${report.range.days === 90 ? ' class="on"' : ''}>90d</a>
    <a href="?days=${report.range.days}&amp;format=json">JSON</a>
  </nav>
</header>
<div class="cards">
  ${cards
    .map(
      (c) =>
        `<div class="card"><h3>${escapeHtml(c.k)}</h3><strong>${escapeHtml(c.v)}</strong><small>${escapeHtml(c.s)}</small>${c.d}</div>`,
    )
    .join('')}
</div>
<div class="chart" id="daily-chart" role="img" aria-label="每日页面浏览与会话趋势图">${chart}</div>
${mapPanel}
<div class="grid">
  ${devicePanel}
  ${table('访问时段（北京时间）', `<div class="hours" id="hour-chart" role="img" aria-label="24 小时访问时段分布图">${hourBars}</div>`, '暂无数据')}
</div>
<div class="grid">
  ${table('内容类型表现', kinds, '暂无内容数据', ' wide')}
</div>
<div class="grid">
  ${table('页面 Top · 浏览 / 停留 / 读完率', pages)}
  ${table('阅读深度 Top（按总停留）', deepRead, '还没有停留数据，部署后新的访问会开始上报')}
</div>
<div class="grid">
  ${table('入口页 · 首屏落在哪里', entries, '暂无数据')}
  ${table('离开页 · 最后看的是哪页', exits, '暂无数据')}
</div>
<div class="grid">
  ${table('来源域名', refs, '暂无外部来源')}
  ${table('语言', languages)}
  ${table('活动来源（UTM）', campaigns, '暂无活动参数')}
  ${table('搜索词', searches, '暂无搜索选中')}
  ${table('外链 Top', outs, '暂无外链点击')}
  ${table('站内播放', plays, '暂无播放')}
</div>
<footer>数据源：Cloudflare D1 · events 表，保留 90 天。此页面不缓存、不索引，仅限 Basic Auth 账号访问。<br />停留时长在页面离开或切换时上报（仅统计可见时间），设备型号由浏览器 UA 归类后只保存型号名；修改密码运行 node ops/set-stats-password.mjs。</footer>
</div>
<script src="/vendor/chart-4.4.7.umd.min.js" defer></script>
<script>
(function () {
  var payload = ${chartPayload};
  function boot() {
    if (!window.Chart) return;
    var cs = getComputedStyle(document.documentElement);
    function token(name, fallback) {
      var value = cs.getPropertyValue(name).trim();
      return value || fallback;
    }
    var accent = token('--accent', '#c90f57');
    var ink = token('--ink', '#19101a');
    var ink2 = token('--ink-2', '#453348');
    var ink3 = token('--ink-3', '#6d5870');
    var ink4 = token('--ink-4', '#9d86a0');
    var rule2 = token('--rule-2', '#cbb19b');
    var paper2 = token('--paper-2', '#fffaf4');
    var mono = "'Geist Mono', ui-monospace, SFMono-Regular, Consolas, monospace";
    Chart.defaults.font.family = mono;
    Chart.defaults.font.size = 10;
    Chart.defaults.color = ink3;
    Chart.defaults.animation = false;
    function scales(options) {
      return {
        x: Object.assign(
          {
            grid: { display: false },
            border: { display: false },
            ticks: { color: ink4, font: { family: mono, size: 9 }, maxRotation: 0, autoSkip: true, padding: 6 },
          },
          options && options.x ? options.x : {},
        ),
        y: Object.assign(
          {
            beginAtZero: true,
            grid: { color: 'color-mix(in srgb, ' + rule2 + ' 34%, transparent)', drawTicks: false },
            border: { display: false },
            ticks: { color: ink4, font: { family: mono, size: 9 }, padding: 6, precision: 0, maxTicksLimit: 5 },
          },
          options && options.y ? options.y : {},
        ),
      };
    }
    function tooltip(extra) {
      return Object.assign(
        {
          backgroundColor: paper2,
          titleColor: ink,
          bodyColor: ink2,
          borderColor: rule2,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          displayColors: true,
          boxWidth: 8,
          boxHeight: 8,
          titleFont: { family: mono, size: 11 },
          bodyFont: { family: mono, size: 11 },
        },
        extra || {},
      );
    }
    function mount(id, aria, config) {
      var host = document.getElementById(id);
      if (!host) return;
      var fallback = host.innerHTML;
      host.classList.add('mounted');
      void host.offsetHeight;
      host.textContent = '';
      var canvas = document.createElement('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', aria);
      host.appendChild(canvas);
      try {
        new Chart(canvas, config);
      } catch (err) {
        host.classList.remove('mounted');
        host.innerHTML = fallback;
      }
    }
    var daily = payload.daily || [];
    if (daily.length) {
      mount('daily-chart', '每日浏览与会话趋势', {
        type: 'bar',
        data: {
          labels: daily.map(function (d) {
            return d.date.slice(5);
          }),
          datasets: [
            {
              label: '浏览',
              data: daily.map(function (d) {
                return d.views;
              }),
              backgroundColor: accent,
              hoverBackgroundColor: accent,
              borderRadius: 3,
              borderSkipped: false,
              maxBarThickness: 24,
              order: 1,
            },
            {
              type: 'line',
              label: '会话',
              data: daily.map(function (d) {
                return d.sessions;
              }),
              borderColor: ink,
              borderWidth: 2,
              pointRadius: 0,
              pointHoverRadius: 3,
              pointBackgroundColor: paper2,
              pointBorderColor: ink,
              tension: 0.3,
              order: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          layout: { padding: { top: 4, right: 2, left: 0, bottom: 0 } },
          plugins: {
            legend: {
              position: 'top',
              align: 'end',
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'rectRounded',
                color: ink3,
                padding: 14,
                font: { family: mono, size: 10 },
              },
            },
            tooltip: tooltip({
              callbacks: {
                title: function (items) {
                  return daily[items[0].dataIndex].date;
                },
                label: function (item) {
                  return item.dataset.label + ' · ' + item.formattedValue;
                },
              },
            }),
          },
          scales: scales(),
        },
      });
    }
    var hours = payload.hours || [];
    if (hours.length) {
      var maxHour = Math.max.apply(
        null,
        hours.map(function (h) {
          return h.views;
        }),
      );
      mount('hour-chart', '访问时段分布（北京时间）', {
        type: 'bar',
        data: {
          labels: hours.map(function (h) {
            return String(h.hour).padStart(2, '0');
          }),
          datasets: [
            {
              label: '浏览',
              data: hours.map(function (h) {
                return h.views;
              }),
              backgroundColor: hours.map(function (h) {
                return maxHour > 0 && h.views === maxHour ? accent : rule2;
              }),
              hoverBackgroundColor: accent,
              borderRadius: 3,
              borderSkipped: false,
              maxBarThickness: 18,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          layout: { padding: { top: 4, right: 2, left: 0, bottom: 0 } },
          plugins: {
            legend: { display: false },
            tooltip: tooltip({
              callbacks: {
                title: function (items) {
                  return items[0].label + ':00–' + items[0].label + ':59（北京时间）';
                },
                label: function (item) {
                  return item.formattedValue + ' 次浏览';
                },
              },
            }),
          },
          scales: scales({
            x: {
              ticks: {
                color: ink4,
                font: { family: mono, size: 9 },
                maxRotation: 0,
                autoSkip: false,
                padding: 6,
                callback: function (value, index) {
                  return index % 3 === 0 ? this.getLabelForValue(value) : '';
                },
              },
            },
          }),
        },
      });
    }
  }
  function start() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(start);
  else start();
})();
</script>
</body>
</html>`;
};

export const onRequestGet = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = ctx;
  const auth = await authorized(request, env);
  if (!auth.configured) {
    return new Response('统计密码尚未设置。请在项目根目录运行：node ops/set-stats-password.mjs', {
      status: 503,
      headers: { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  if (!auth.ok) {
    return new Response('Authentication required', {
      status: 401,
      headers: {
        ...HEADERS,
        'content-type': 'text/plain; charset=utf-8',
        'www-authenticate': 'Basic realm="AgentNews Stats", charset="UTF-8"',
      },
    });
  }
  if (!env.DB) {
    return new Response('D1 未绑定', {
      status: 503,
      headers: { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  const days = rangeFrom(request);
  const report = await buildReport(env, days);
  if (new URL(request.url).searchParams.get('format') === 'json') {
    return new Response(JSON.stringify(report, null, 2), { status: 200, headers: JSON_HEADERS });
  }
  return new Response(renderHtml(report), { status: 200, headers: HEADERS });
};
