/**
 * 私有统计看板：/stats/
 *
 * - HTTP Basic Auth 保护，凭据来自 Pages 环境变量 STATS_USER / STATS_PASS
 * - 直接读 D1 events 表，不落任何新的埋点
 * - ?days=7|30|90 切换窗口，?format=json 返回同一份数据
 * - 不缓存、不索引、不引用外部资源
 */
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

const normalizePath = (p: unknown): string => {
  const value = String(p ?? '');
  if (!value) return '(unknown)';
  if (value === '/') return value;
  return value.replace(/\/$/, '');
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

const buildReport = async (env: Env, days: number) => {
  const since = Date.now() - days * DAY;
  const totalsRows = await query(
    env,
    'SELECT event, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? GROUP BY event',
    [since],
  );
  const byEvent: Record<string, { n: number; sessions: number }> = {};
  for (const r of totalsRows) {
    byEvent[String(r.event)] = { n: Number(r.n), sessions: Number(r.sessions) };
  }

  const [dailyRows, sessionRows, decisionRows, pageRows, refRows, countryRows, langRows, deviceRows, searchRows, outRows, playRows] =
    await Promise.all([
      query(
        env,
        "SELECT date(ts / 1000, 'unixepoch', '+8 hours') AS d, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' GROUP BY d ORDER BY d",
        [since],
      ),
      query(env, "SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND event = 'view' GROUP BY session", [since]),
      query(env, "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND event IN ('compare','out')", [since]),
      query(env, "SELECT path, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY path ORDER BY n DESC LIMIT 10", [since]),
      query(
        env,
        "SELECT ref, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' AND COALESCE(ref,'') <> '' GROUP BY ref ORDER BY n DESC LIMIT 8",
        [since],
      ),
      query(
        env,
        "SELECT COALESCE(NULLIF(country,''),'??') AS c, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' GROUP BY c ORDER BY sessions DESC LIMIT 8",
        [since],
      ),
      query(env, "SELECT COALESCE(NULLIF(lang,''),'??') AS l, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY l ORDER BY n DESC", [since]),
      query(env, "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY d ORDER BY n DESC", [since]),
      query(
        env,
        "SELECT q, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'search' AND COALESCE(q,'') <> '' GROUP BY q ORDER BY n DESC LIMIT 10",
        [since],
      ),
      query(
        env,
        "SELECT agent, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'out' AND COALESCE(agent,'') <> '' GROUP BY agent ORDER BY n DESC LIMIT 8",
        [since],
      ),
      query(env, "SELECT path, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'play' GROUP BY path ORDER BY n DESC LIMIT 8", [since]),
    ]);

  const sessionCounts = sessionRows.map((r) => Number(r.c));
  const viewSessions = sessionCounts.length;
  const views = sessionCounts.reduce((sum, n) => sum + n, 0);
  const bounced = sessionCounts.filter((n) => n === 1).length;
  const decisions = Number(decisionRows[0]?.n ?? 0);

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

  return {
    range: { days, since: new Date(since).toISOString(), until: new Date().toISOString() },
    totals: {
      views,
      viewSessions,
      pagesPerSession: viewSessions ? views / viewSessions : 0,
      bounced,
      bounceRate: viewSessions ? bounced / viewSessions : 0,
      decisionSessions: decisions,
      decisionRate: viewSessions ? decisions / viewSessions : 0,
      outbound: byEvent.out?.n ?? 0,
      compare: byEvent.compare?.n ?? 0,
      searches: byEvent.search?.n ?? 0,
      plays: byEvent.play?.n ?? 0,
      subscribes: byEvent.subscribe?.n ?? 0,
    },
    daily,
    pages: [...pageMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([path, n]) => ({ path, views: n })),
    referrers: refRows.map((r) => ({ host: String(r.ref), views: Number(r.n), sessions: Number(r.sessions) })),
    countries: countryRows.map((r) => ({ country: String(r.c), sessions: Number(r.sessions) })),
    languages: langRows.map((r) => ({ lang: String(r.l), views: Number(r.n) })),
    devices: deviceRows.map((r) => ({ device: String(r.d), views: Number(r.n) })),
    searches: searchRows.map((r) => ({ query: String(r.q), selections: Number(r.n) })),
    outboundAgents: outRows.map((r) => ({ agent: String(r.agent), clicks: Number(r.n) })),
    plays: playRows.map((r) => ({ path: String(r.path), plays: Number(r.n), sessions: Number(r.sessions) })),
  };
};

type Report = Awaited<ReturnType<typeof buildReport>>;

const table = (title: string, rows: string, empty = '暂无数据'): string => `
  <section class="panel">
    <h2>${escapeHtml(title)}</h2>
    ${rows || `<p class="empty">${escapeHtml(empty)}</p>`}
  </section>`;

const listRows = (rows: { label: string; value: string }[]): string =>
  rows.length
    ? `<table><tbody>${rows
        .map(
          (r) =>
            `<tr><td class="num">${escapeHtml(r.value)}</td><td>${escapeHtml(r.label)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';

const renderHtml = (report: Report): string => {
  const { totals, daily } = report;
  const max = Math.max(...daily.map((d) => d.views), 1);
  const devName: Record<string, string> = { m: '手机', t: '平板', d: '桌面', '??': '未知' };
  const rangeLabel = `${report.range.since.slice(0, 10)} → ${report.range.until.slice(0, 10)}`;

  const cards = [
    ['页面浏览', fmt(totals.views), `${fmt(totals.viewSessions)} 个会话`],
    ['人均浏览', totals.pagesPerSession.toFixed(2), '页 / 会话'],
    ['单页会话', pct(totals.bounced, totals.viewSessions), `${fmt(totals.bounced)} / ${fmt(totals.viewSessions)}`],
    ['决策会话', fmt(totals.decisionSessions), `决策率 ${pct(totals.decisionSessions, totals.viewSessions)}`],
    ['外链点击', fmt(totals.outbound), `对比 ${fmt(totals.compare)}`],
    ['站内播放', fmt(totals.plays), '播客 + 视频'],
    ['搜索选中', fmt(totals.searches), `订阅 ${fmt(totals.subscribes)}`],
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

  const pages = listRows(report.pages.map((p) => ({ label: p.path, value: fmt(p.views) })));
  const refs = listRows(report.referrers.map((r) => ({ label: r.host, value: `${fmt(r.sessions)} 会话` })));
  const countries = listRows(report.countries.map((r) => ({ label: r.country, value: `${fmt(r.sessions)} 会话` })));
  const languages = listRows(report.languages.map((r) => ({ label: r.lang === 'zh' ? '中文' : r.lang === 'en' ? 'English' : '未知', value: fmt(r.views) })));
  const devices = listRows(report.devices.map((r) => ({ label: devName[r.device] ?? r.device, value: fmt(r.views) })));
  const searches = listRows(report.searches.map((r) => ({ label: r.query, value: fmt(r.selections) })));
  const outs = listRows(report.outboundAgents.map((r) => ({ label: r.agent, value: fmt(r.clicks) })));
  const plays = listRows(report.plays.map((r) => ({ label: r.path, value: fmt(r.plays) })));

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>AgentNews · 私有统计</title>
<style>
:root { --paper:#f7eee3; --paper-2:#fffaf4; --paper-3:#f0e1d1; --rule:#e6d3c0; --rule-2:#cbb19b; --ink:#19101a; --ink-2:#453348; --ink-3:#6d5870; --ink-4:#9d86a0; --accent:#c90f57; --sunset:linear-gradient(112deg,#ff2f7e 0%,#ff6a2a 46%,#ffc14a 100%); --ok:#14794a; --sans:'Geist',system-ui,-apple-system,'Segoe UI','PingFang SC','Noto Sans SC',sans-serif; --mono:'Geist Mono','Cascadia Mono',Consolas,ui-monospace,monospace; }
@font-face { font-family:'Geist'; src:url('/fonts/geist-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }
@font-face { font-family:'Geist Mono'; src:url('/fonts/geist-mono-latin.woff2') format('woff2'); font-weight:100 900; font-style:normal; font-display:swap; }
* { box-sizing:border-box; margin:0; padding:0; }
body { background:var(--paper); color:var(--ink); font:15px/1.55 var(--sans); padding:28px 18px 48px; }
.wrap { max-width:1120px; margin:0 auto; }
header { display:flex; align-items:flex-end; justify-content:space-between; gap:18px; flex-wrap:wrap; padding-bottom:14px; border-bottom:2px solid var(--ink); }
h1 { font-size:26px; letter-spacing:-.02em; }
h1 b { background:var(--sunset); padding:0 6px; color:#220914; }
.sub { font:11px var(--mono); letter-spacing:.06em; color:var(--ink-3); margin-top:6px; }
nav { display:flex; gap:6px; flex-wrap:wrap; }
nav a { padding:6px 11px; border:1px solid var(--rule-2); background:var(--paper-2); font:11px var(--mono); letter-spacing:.06em; text-decoration:none; color:var(--ink-2); }
nav a.on { background:var(--ink); color:var(--paper); border-color:var(--ink); }
.cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:8px; margin:18px 0; }
.card { padding:12px 14px; border:1px solid var(--rule); background:var(--paper-2); }
.card h3 { font:10px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--ink-3); }
.card strong { display:block; margin-top:5px; font:500 24px var(--mono); letter-spacing:-.03em; }
.card small { color:var(--ink-3); font:10.5px var(--mono); }
.chart { display:flex; align-items:flex-end; gap:3px; height:150px; padding:12px 14px 0; border:1px solid var(--rule); background:var(--paper-2); }
.day { position:relative; flex:1; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; min-width:0; }
.bar { width:70%; background:var(--sunset); border:1px solid var(--ink); border-bottom:0; }
.count { font:9px var(--mono); color:var(--ink-3); margin-bottom:2px; }
.date { font:9px var(--mono); color:var(--ink-4); margin-top:4px; white-space:nowrap; transform:rotate(-45deg); transform-origin:top left; height:26px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:10px; margin-top:12px; }
.panel { border:1px solid var(--rule); background:var(--paper-2); padding:12px 14px; min-width:0; }
.panel h2 { font:10.5px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--ink-3); padding-bottom:8px; border-bottom:1px solid var(--rule); }
table { width:100%; border-collapse:collapse; font-size:12.5px; }
td { padding:5px 0; border-bottom:1px solid color-mix(in srgb,var(--rule) 55%,transparent); vertical-align:top; }
td.num { width:74px; font:11.5px var(--mono); color:var(--ink-2); white-space:nowrap; }
.empty { padding:10px 0; color:var(--ink-4); font-size:12px; }
footer { margin-top:22px; font:10.5px/1.7 var(--mono); color:var(--ink-4); }
@media (max-width:560px){ body{padding:18px 12px 36px} h1{font-size:21px} .chart{height:120px;gap:1px} .date{display:none} .cards{grid-template-columns:repeat(2,1fr)} }
</style>
</head>
<body>
<div class="wrap">
<header>
  <div>
    <h1><b>A</b> AgentNews · 私有统计</h1>
    <div class="sub">${escapeHtml(rangeLabel)} · 按北京时间分日 · 生成于 ${escapeHtml(new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' '))}（北京时间）</div>
  </div>
  <nav>
    <a href="?days=1"${report.range.days === 1 ? ' class="on"' : ''}>24h</a>
    <a href="?days=7"${report.range.days === 7 ? ' class="on"' : ''}>7d</a>
    <a href="?days=30"${report.range.days === 30 ? ' class="on"' : ''}>30d</a>
    <a href="?days=90"${report.range.days === 90 ? ' class="on"' : ''}>90d</a>
    <a href="?days=${report.range.days}&amp;format=json">JSON</a>
  </nav>
</header>
<div class="cards">
  ${cards.map(([k, v, s]) => `<div class="card"><h3>${escapeHtml(k)}</h3><strong>${escapeHtml(v)}</strong><small>${escapeHtml(s)}</small></div>`).join('')}
</div>
<div class="chart">${chart}</div>
<div class="grid">
  ${table('页面 Top', pages)}
  ${table('来源域名', refs, '暂无外部来源')}
  ${table('国家 / 地区', countries)}
  ${table('语言', languages)}
  ${table('设备', devices)}
  ${table('搜索词', searches, '暂无搜索选中')}
  ${table('外链 Top', outs, '暂无外链点击')}
  ${table('站内播放', plays, '暂无播放')}
</div>
<footer>数据源：Cloudflare D1 · events 表，保留 90 天。此页面不缓存、不索引，仅限 Basic Auth 账号访问。<br />修改密码：在 Pages 项目的环境变量里更新 STATS_PASS，然后重新部署。</footer>
</div>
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
