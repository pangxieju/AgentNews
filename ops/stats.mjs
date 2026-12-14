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
 *   流量：日趋势 / 访问时段 / 页面 / 来源域名 / 国家 / 语言 / 设备与型号 / UTM
 *   内容：页面浏览 / 停留时长 / 读完率 / 内容类型 / 入口页 / 离开页
 *   行为：搜索词 / 播客与视频播放 / 外链 / 对比 / 订阅
 *   质量：人均浏览页数、单页会话占比、决策率，以及等长上一周期环比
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
const prevSince = since - days * DAY;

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
const fmtDuration = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (!s) return '0s';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}m${String(r).padStart(2, '0')}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, '0')}m`;
};
const normalizePath = (p) => {
  if (!p) return '(unknown)';
  if (p === '/') return p;
  return p.replace(/\/$/, '');
};
const kindOf = (path) => {
  const s = normalizePath(path).replace(/^\/zh(?=\/|$)/, '') || '/';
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
const devType = (d) => (d === 'm' || d === 't' ? 'mobile' : d === 'd' ? 'desktop' : 'unknown');
const devName = { m: '手机', t: '平板', d: '桌面', '??': '未知' };
const modelLabel = (d, m) => {
  if (!m || m === '??') return d === '??' ? '未知设备' : `${devName[d] ?? d}（未识别型号）`;
  if (d === 'd') return m === 'Mac' ? 'macOS' : m === 'Windows' ? 'Windows' : m === 'Linux' ? 'Linux 桌面' : m;
  return m;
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
  const visitors = await one(
    "SELECT COUNT(DISTINCT vid) AS n FROM events WHERE ts >= ? AND event = 'view' AND COALESCE(vid,'') <> ''",
    [since],
  );

  const stayAgg = (
    await d1(
      "SELECT COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full FROM events WHERE ts >= ? AND event = 'stay'",
      [since],
    )
  )[0] ?? { ms: 0, segs: 0, full: 0 };
  const stayMs = Number(stayAgg.ms);
  const readRate = Number(stayAgg.segs) ? Number(stayAgg.full) / Number(stayAgg.segs) : 0;

  const topPagesRaw = await d1(
    "SELECT path, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY path ORDER BY n DESC",
    [since],
  );
  const pageMap = new Map();
  for (const r of topPagesRaw) {
    const p = normalizePath(r.path);
    pageMap.set(p, (pageMap.get(p) ?? 0) + Number(r.n));
  }
  const stayPathRows = await d1(
    "SELECT path, COALESCE(SUM(t),0) AS ms, COUNT(*) AS segs, COALESCE(SUM(CASE WHEN sd >= 75 THEN 1 ELSE 0 END),0) AS full FROM events WHERE ts >= ? AND event = 'stay' GROUP BY path",
    [since],
  );
  const stayByPath = new Map();
  for (const r of stayPathRows) {
    const p = normalizePath(r.path);
    const hit = stayByPath.get(p) ?? { ms: 0, segs: 0, full: 0 };
    hit.ms += Number(r.ms);
    hit.segs += Number(r.segs);
    hit.full += Number(r.full);
    stayByPath.set(p, hit);
  }
  const topPages = [...pageMap.entries()].sort((a, b) => b[1] - a[1]);
  const pages = topPages.slice(0, 10).map(([path, views]) => {
    const s = stayByPath.get(path);
    return {
      path,
      views,
      avgDwell: s && views ? s.ms / views : 0,
      readRate: s?.segs ? s.full / s.segs : 0,
    };
  });

  const kindMap = new Map();
  for (const [p, views] of pageMap) {
    const kind = kindOf(p);
    const hit = kindMap.get(kind) ?? { kind, views: 0, ms: 0, segs: 0, full: 0 };
    hit.views += views;
    kindMap.set(kind, hit);
  }
  for (const [p, s] of stayByPath) {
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

  const deepRead = topPages
    .map(([path, views]) => {
      const s = stayByPath.get(path);
      return { path, views, totalMs: s?.ms ?? 0, avgDwell: s && views ? s.ms / views : 0 };
    })
    .filter((p) => p.totalMs > 0)
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 6);

  const refs = await d1(
    "SELECT ref, COUNT(*) AS n, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' AND COALESCE(ref,'') <> '' GROUP BY ref ORDER BY n DESC LIMIT 8",
    [since],
  );
  const countries = await d1(
    "SELECT COALESCE(NULLIF(country,''),'??') AS c, COUNT(*) AS views, COUNT(DISTINCT session) AS sessions FROM events WHERE ts >= ? AND event = 'view' GROUP BY c ORDER BY views DESC LIMIT 12",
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
  const deviceModelsRaw = await d1(
    "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COALESCE(NULLIF(dm,''),'??') AS m, COUNT(*) AS n FROM events WHERE ts >= ? AND event = 'view' GROUP BY d, m ORDER BY n DESC",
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

  // 上一等长周期（环比）
  const pRows = await d1(
    'SELECT event, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? GROUP BY event',
    [prevSince, since],
  );
  const prevByEvent = Object.fromEntries(pRows.map((t) => [t.event, Number(t.n)]));
  const pSessions = await d1(
    "SELECT session, COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY session",
    [prevSince, since],
  );
  const prevSessions = pSessions.length;
  const prevViews = pSessions.reduce((s, r) => s + Number(r.c), 0);
  const prevBounced = pSessions.filter((r) => Number(r.c) === 1).length;
  const prevDecisions = await one(
    "SELECT COUNT(DISTINCT session) AS n FROM events WHERE ts >= ? AND ts < ? AND event IN ('compare','out')",
    [prevSince, since],
  );
  const prevStayMs = await one(
    "SELECT COALESCE(SUM(t),0) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'stay'",
    [prevSince, since],
  );
  const prevModels = await d1(
    "SELECT COALESCE(NULLIF(dev,''),'??') AS d, COALESCE(NULLIF(dm,''),'??') AS m, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' GROUP BY d, m",
    [prevSince, since],
  );
  const prevModelMap = new Map(prevModels.map((r) => [`${r.d}|${r.m}`, Number(r.n)]));
  const prevVisitors = await one(
    "SELECT COUNT(DISTINCT vid) AS n FROM events WHERE ts >= ? AND ts < ? AND event = 'view' AND COALESCE(vid,'') <> ''",
    [prevSince, since],
  );

  const avgDwell = totalViews ? stayMs / totalViews : 0;
  const prevDwell = prevViews ? prevStayMs / prevViews : 0;
  const rel = (cur, prev) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);

  const deviceModels = deviceModelsRaw.slice(0, 10).map((r) => {
    const share = totalViews ? Number(r.n) / totalViews : 0;
    const prevShare = prevViews ? (prevModelMap.get(`${r.d}|${r.m}`) ?? 0) / prevViews : null;
    return {
      device: r.d,
      type: devType(r.d),
      label: modelLabel(r.d, r.m),
      views: Number(r.n),
      share,
      deltaPp: prevShare === null ? null : (share - prevShare) * 100,
    };
  });

  const dailyIdx = daily.map((r) => ({ date: r.d, views: Number(r.views), sessions: Number(r.sessions) }));
  const half = Math.floor(dailyIdx.length / 2);
  const firstHalf = dailyIdx.slice(0, half).reduce((s, r) => s + r.views, 0);
  const secondHalf = dailyIdx.slice(half).reduce((s, r) => s + r.views, 0);
  const trend = firstHalf > 0 ? ((secondHalf - firstHalf) / firstHalf) * 100 : null;

  const report = {
    range: { days, since: new Date(since).toISOString(), until: new Date().toISOString() },
    totals: {
      views: totalViews,
      visitors,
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
      stayMs,
      avgDwell,
      readRate,
      viewTrendPct: trend,
      prev: {
        views: prevViews,
        visitors: prevVisitors,
        sessions: prevSessions,
        bounceRate: prevSessions ? prevBounced / prevSessions : 0,
        decisionSessions: prevDecisions,
        avgDwell: prevDwell,
        outbound: prevByEvent.out ?? 0,
        plays: prevByEvent.play ?? 0,
        searches: prevByEvent.search ?? 0,
      },
    },
    daily: dailyIdx,
    pages,
    deepRead,
    kinds,
    referrers: refs.map((r) => ({ host: r.ref, views: Number(r.n), sessions: Number(r.sessions) })),
    countries: countries.map((r) => ({ country: r.c, views: Number(r.views), sessions: Number(r.sessions) })),
    languages: langs.map((r) => ({ lang: r.l, views: Number(r.n) })),
    devices: devices.map((r) => ({ device: r.d, views: Number(r.n) })),
    deviceModels,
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
  const relText = (cur, prev) => {
    const v = rel(cur, prev);
    if (v === null) return '—';
    return `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`;
  };
  const trendLabel = trend === null ? '—' : `${trend >= 0 ? '+' : ''}${trend.toFixed(0)}%`;

  console.log(
    `\nAgentNews · 最近 ${days} 天（${report.range.since.slice(0, 10)} → ${report.range.until.slice(0, 10)}，按北京时间分日）\n`,
  );
  console.log('  总览（括号内为较上一周期）');
  console.log(`    页面浏览        ${fmt(totalViews)} 次 / ${fmt(viewedSessions)} 个会话（${relText(totalViews, prevViews)}）`);
  console.log(`    独立访客        ${fmt(visitors)}（${relText(visitors, prevVisitors)}）`);
  console.log(`    人均浏览        ${report.totals.pagesPerSession.toFixed(2)} 页`);
  console.log(`    平均停留        ${fmtDuration(avgDwell)} / 次浏览（${relText(avgDwell, prevDwell)}）`);
  console.log(`    读完率          ${pct(readRate, 1)}（滚动 ≥75%）`);
  console.log(`    单页会话        ${pct(bounced, viewedSessions)}（${fmt(bounced)} / ${fmt(viewedSessions)}）`);
  console.log(`    决策会话        ${fmt(decisionSessions)}   决策率 ${pct(decisionSessions, viewedSessions)}（${relText(decisionSessions, prevDecisions)}）`);
  console.log(`    外链点击        ${fmt(byEvent.out?.n ?? 0)} 次`);
  console.log(`    站内播放        ${fmt(byEvent.play?.n ?? 0)} 次`);
  console.log(`    搜索选中        ${fmt(byEvent.search?.n ?? 0)} 次`);
  console.log(`    订阅            ${fmt(subscribeN)}`);
  console.log(`    前后半程趋势    ${trendLabel}`);

  if (dailyIdx.length) {
    const max = Math.max(...dailyIdx.map((r) => r.views), 1);
    console.log('\n  每日浏览');
    for (const r of dailyIdx) {
      console.log(`    ${r.date}  ${bar(r.views, max)}  ${String(r.views).padStart(5)}  (${r.sessions} 会话)`);
    }
  } else {
    console.log('\n  每日浏览        暂无数据');
  }

  const section = (title, rows, render) => {
    if (!rows.length) return;
    console.log(`\n  ${title}`);
    for (const r of rows) console.log(`    ${render(r)}`);
  };

  section('页面 Top · 浏览 / 平均停留 / 读完率', pages, (p) =>
    `${String(p.views).padStart(5)}  ${fmtDuration(p.avgDwell).padEnd(7)}  ${pct(p.readRate, 1).padStart(6)}  ${p.path}`,
  );
  section('内容类型', kinds, (k) =>
    `${String(k.views).padStart(5)}  ${fmtDuration(k.avgDwell).padEnd(7)}  ${pct(k.readRate, 1).padStart(6)}  ${k.kind}`,
  );
  section('阅读深度 Top（按总停留）', deepRead, (p) =>
    `${fmtDuration(p.totalMs).padStart(6)}  平均 ${fmtDuration(p.avgDwell).padEnd(6)}  ${p.path}`,
  );
  section('来源域名', refs, (r) => `${String(r.sessions).padStart(5)} 会话  ${r.ref}  (${r.views} 浏览)`);
  section('国家/地区', countries, (r) => `${String(r.sessions).padStart(5)} 会话  ${r.c}  (${r.views} 浏览)`);
  section('语言', langs, (r) => `${String(r.n).padStart(5)}  ${r.l}`);
  section('设备', devices, (r) => `${String(r.n).padStart(5)}  ${devName[r.d] ?? r.d}`);
  section('设备型号（占比 · 环比上期）', deviceModels, (m) => {
    const d = m.deltaPp === null ? '—' : `${m.deltaPp >= 0 ? '+' : ''}${m.deltaPp.toFixed(1)}pp`;
    return `${pct(m.share, 1).padStart(6)}  ${d.padStart(7)}  ${m.label}`;
  });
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
    if (avgDwell > 0 && avgDwell < 8000) {
      console.log('    · 平均停留不足 8 秒：首屏信息密度 / 加载速度需要检查。');
    }
    if (Number(stayAgg.segs) > 20 && readRate < 0.35) {
      console.log('    · 读完率低于 35%：正文太长或被模块打断，考虑折叠次要内容。');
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
    if (deepRead[0]) {
      console.log(`    · 停留最久的内容 ${deepRead[0].path}：把这条做成可分享的入口或加相关推荐。`);
    }
  }
  console.log('');
};

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
