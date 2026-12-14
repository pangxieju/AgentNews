#!/usr/bin/env node
/**
 * AgentNews 流量与决策周报（Cloudflare D1 只读）。
 *
 * 北极星：每周决策会话 = 有 compare 或 out 事件的独立 session。
 * 用法：
 *   node ops/stats.mjs                  # 最近 7 天
 *   node ops/stats.mjs --days=30        # 最近 30 天
 *   node ops/stats.mjs --json           # 机器可读（供每日优化任务使用）
 *   node ops/stats.mjs --purge          # 删除 90 天前的事件（保留最近 90 天）
 *
 * 维度：
 *   流量：日趋势 / 页面 / 来源域名 / 国家 / 语言 / 设备 / UTM
 *   行为：搜索词 / 播客与视频播放 / 外链 / 对比 / 订阅
 *   质量：人均浏览页数、单页会话占比、决策率
 *
 * 凭据：CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID（读 .env.local 或系统环境变量）
 */
import { existsSync, readFileSync } from 'node:fs';

const D1_ID = '7993bc4f-bb1b-4791-8c47-1086ccc96006';
const DAY = 86_400_000;

for (const f of ['.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) {
  console.error('缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID');
  process.exit(1);
}

const args = process.argv.slice(2);
const days = Number((args.find((a) => a.startsWith('--days=')) ?? '--days=7').split('=')[1]) || 7;
const purge = args.includes('--purge');
const asJson = args.includes('--json');
const since = Date.now() - days * DAY;

async function d1(sql, params = []) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${D1_ID}/query`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    },
  );
  const json = await res.json();
  if (!json.success) throw new Error(JSON.stringify(json.errors ?? json));
  return json.result?.[0]?.results ?? [];
}

const fmt = (n) => Number(n ?? 0).toLocaleString('en-US');
const pct = (n, d) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—');
const normalizePath = (p) => {
  if (!p) return '(unknown)';
  if (p === '/') return p;
  return p.replace(/\/$/, '');
};

const one = async (sql, params = [], key = 'n') => (await d1(sql, params))[0]?.[key] ?? 0;

const run = async () => {
  if (purge) {
    const cut = Date.now() - 90 * DAY;
    await d1('DELETE FROM events WHERE ts < ?', [cut]);
    console.log(`已清理 90 天前的事件（cutoff ${new Date(cut).toISOString().slice(0, 10)}）`);
  }

  const totals = await d1(
    'SELECT event, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? GROUP BY event',
    [since],
  );
  const byEvent = Object.fromEntries(totals.map((t) => [t.event, { n: Number(t.n), sessions: Number(t.sessions) }]));

  const daily = await d1(
    "SELECT date(ts / 1000, 'unixepoch', '+8 hours') AS d, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' GROUP BY d ORDER BY d",
    [since],
  );
  const decisionSessions = await one(
    "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND event IN ('compare','out')",
    [since],
  );
  const pagesPerSessionRows = await d1(
    "SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND event = 'view' GROUP BY session",
    [since],
  );
  const viewedSessions = pagesPerSessionRows.length;
  const totalViews = pagesPerSessionRows.reduce((s, r) => s + Number(r.c), 0);
  const bounced = pagesPerSessionRows.filter((r) => Number(r.c) === 1).length;

  const topPagesRaw = await d1(
    "SELECT path, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY path ORDER BY n DESC LIMIT 12",
    [since],
  );
  const pageMap = new Map();
  for (const r of topPagesRaw) {
    const p = normalizePath(r.path);
    pageMap.set(p, (pageMap.get(p) ?? 0) + Number(r.n));
  }
  const topPages = [...pageMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);

  const refs = await d1(
    "SELECT ref, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' AND COALESCE(ref,'') <> '' GROUP BY ref ORDER BY n DESC LIMIT 8",
    [since],
  );
  const countries = await d1(
    "SELECT COALESCE(NULLIF(country,''),'??') AS c, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' GROUP BY c ORDER BY sessions DESC LIMIT 8",
    [since],
  );
  const langs = await d1(
    "SELECT COALESCE(NULLIF(lang,''),'??') AS l, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY l ORDER BY n DESC",
    [since],
  );
  const devices = await d1(
    "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY d ORDER BY n DESC",
    [since],
  );
  const utms = await d1(
    "SELECT utm, COUNT(*) AS n FROM events WHERE ts >= ? AND COALESCE(utm,'') <> '' GROUP BY utm ORDER BY n DESC LIMIT 6",
    [since],
  );
  const searches = await d1(
    "SELECT q, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'search' AND COALESCE(q,'') <> '' GROUP BY q ORDER BY n DESC LIMIT 10",
    [since],
  );
  const outs = await d1(
    "SELECT agent, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'out' AND COALESCE(agent,'') <> '' GROUP BY agent ORDER BY n DESC LIMIT 8",
    [since],
  );
  const plays = await d1(
    "SELECT path, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'play' GROUP BY path ORDER BY n DESC LIMIT 8",
    [since],
  );
  const subscribeN = byEvent.subscribe?.n ?? 0;

  const dailyIdx = daily.map((r) => ({ date: r.d, views: Number(r.views), sessions: Number(r.sessions) }));
  const half = Math.floor(dailyIdx.length / 2);
  const firstHalf = dailyIdx.slice(0, half).reduce((s, r) => s + r.views, 0);
  const secondHalf = dailyIdx.slice(half).reduce((s, r) => s + r.views, 0);
  const trend = firstHalf > 0 ? ((secondHalf - firstHalf) / firstHalf) * 100 : null;

  const report = {
    range: { days, since: new Date(since).toISOString(), until: new Date().toISOString() },
    totals: {
      views: totalViews,
      viewSessions: viewedSessions,
      pagesPerSession: viewedSessions ? totalViews / viewedSessions : 0,
      bounced,
      bounceRate: viewedSessions ? bounced / viewedSessions : 0,
      decisionSessions,
      decisionRate: viewedSessions ? decisionSessions / viewedSessions : 0,
      outbound: byEvent.out?.n ?? 0,
      compare: byEvent.compare?.n ?? 0,
      searches: byEvent.search?.n ?? 0,
      plays: byEvent.play?.n ?? 0,
      subscribes: subscribeN,
      viewTrendPct: trend,
    },
    daily: dailyIdx,
    pages: topPages.map(([path, n]) => ({ path, views: n })),
    referrers: refs.map((r) => ({ host: r.ref, views: Number(r.n), sessions: Number(r.sessions) })),
    countries: countries.map((r) => ({ country: r.c, sessions: Number(r.sessions) })),
    languages: langs.map((r) => ({ lang: r.l, views: Number(r.n) })),
    devices: devices.map((r) => ({ device: r.d, views: Number(r.n) })),
    campaigns: utms.map((r) => ({ utm: r.utm, views: Number(r.n) })),
    searches: searches.map((r) => ({ query: r.q, selections: Number(r.n) })),
    outboundAgents: outs.map((r) => ({ agent: r.agent, clicks: Number(r.n) })),
    plays: plays.map((r) => ({ path: r.path, plays: Number(r.n), sessions: Number(r.sessions) })),
    events: byEvent,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const bar = (n, max, width = 18) => {
    const cells = max > 0 ? Math.round((n / max) * width) : 0;
    return '█'.repeat(cells) + '·'.repeat(Math.max(0, width - cells));
  };
  const trendLabel = trend === null ? '—' : `${trend >= 0 ? '+' : ''}${trend.toFixed(0)}%`;
  const devName = { m: '手机', t: '平板', d: '桌面', '??': '未知' };

  console.log(`\nAgentNews · 最近 ${days} 天（${report.range.since.slice(0, 10)} → ${report.range.until.slice(0, 10)}，按北京时间分日）\n`);
  console.log('  总览');
  console.log(`    页面浏览        ${fmt(totalViews)} 次 / ${fmt(viewedSessions)} sessions`);
  console.log(`    人均浏览        ${report.totals.pagesPerSession.toFixed(2)} 页`);
  console.log(`    单页会话        ${pct(bounced, viewedSessions)}（${fmt(bounced)} / ${fmt(viewedSessions)}）`);
  console.log(`    决策会话        ${fmt(decisionSessions)}   决策率 ${pct(decisionSessions, viewedSessions)}`);
  console.log(`    外链点击        ${fmt(byEvent.out?.n ?? 0)} 次`);
  console.log(`    站内播放        ${fmt(byEvent.play?.n ?? 0)} 次`);
  console.log(`    搜索选中        ${fmt(byEvent.search?.n ?? 0)} 次`);
  console.log(`    订阅            ${fmt(subscribeN)}`);
  console.log(`    前后半程趋势    ${trendLabel}`);

  if (dailyIdx.length) {
    const max = Math.max(...dailyIdx.map((r) => r.views), 1);
    console.log('\n  每日浏览');
    for (const r of dailyIdx) {
      console.log(`    ${r.date}  ${bar(r.views, max)}  ${String(r.views).padStart(5)}  (${r.sessions} sessions)`);
    }
  } else {
    console.log('\n  每日浏览        暂无数据');
  }

  const section = (title, rows, render) => {
    if (!rows.length) return;
    console.log(`\n  ${title}`);
    for (const r of rows) console.log(`    ${render(r)}`);
  };

  section('页面 Top', topPages, ([path, n]) => `${String(n).padStart(5)}  ${path}`);
  section('来源域名', refs, (r) => `${String(r.sessions).padStart(5)} sessions  ${r.ref}`);
  section('国家/地区', countries, (r) => `${String(r.sessions).padStart(5)} sessions  ${r.c}`);
  section('语言', langs, (r) => `${String(r.n).padStart(5)}  ${r.l}`);
  section('设备', devices, (r) => `${String(r.n).padStart(5)}  ${devName[r.d] ?? r.d}`);
  section('活动来源', utms, (r) => `${String(r.n).padStart(5)}  ${r.utm}`);
  section('搜索词', searches, (r) => `${String(r.n).padStart(5)}  ${r.q}`);
  section('外链 Top', outs, (r) => `${String(r.n).padStart(5)}  ${r.agent}`);
  section('播放 Top', plays, (r) => `${String(r.n).padStart(5)}  ${r.path}`);

  console.log('\n  今日建议');
  if (!viewedSessions) {
    console.log('    · 还没有流量数据：先确认 /api/e 与 D1 已部署，再在真实浏览器打开站点。');
  } else {
    if (report.totals.pagesPerSession < 1.5) {
      console.log('    · 人均浏览不足 1.5 页：加强详情页的「相关条目 / 下一步」链接。');
    }
    if (bounced / viewedSessions > 0.6) {
      console.log('    · 单页会话偏高：首屏给出更多可点入口，减少只读一条就走。');
    }
    const mobile = devices.find((r) => r.d === 'm')?.n ?? 0;
    const allDev = devices.reduce((s, r) => s + Number(r.n), 0);
    if (allDev && mobile / allDev > 0.6) {
      console.log('    · 手机流量占多数：优先检查 390px 下的首屏与站内播放。');
    }
    if ((byEvent.play?.n ?? 0) === 0) {
      console.log('    · 还没有站内播放：把播客/视频入口在首页再提前一屏。');
    }
    if (topPages[0]) {
      console.log(`    · 最大入口 ${topPages[0][0]}：在它下面补一条通往决策工具的路径。`);
    }
  }
  console.log('');
};

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
