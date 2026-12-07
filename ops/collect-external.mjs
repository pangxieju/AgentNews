#!/usr/bin/env node
/**
 * 外部公开评测采集（无需 API Key）：Terminal-Bench 4.1 + SWE-bench。
 *
 * 设计约束：
 * - 只采「公开榜单」的公开数字，按 agent 取最佳公开成绩，保留来源与链接；
 * - 不做跨榜单合并、不改写成我们的实测；页面上明确标「外部评测」；
 * - 每天最多跑一次，带 UA 与超时，失败不清空旧数据（写临时文件再原子替换）。
 *
 * 产物：data/external/latest.json
 *   { fetched_at, sources[], agents{slug:[{source,label,model,value,ci,date,entries,url}]}, unmatched{} }
 */
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'data', 'external');
const OUT = join(OUT_DIR, 'latest.json');

/** 外部 agent 名称 → 我们的 slug。只放有把握的映射；未命中的写进 unmatched 供人工复核。 */
const ALIASES = {
  'aider': 'aider',
  'muse code': 'muse-code',
  'atlassian rovo dev': 'rovo-dev',
  'acoder': 'acoder',
  'swe-fixer': 'swe-fixer',
  'sonar foundation agent': 'sonar-foundation-agent',
  'refact.ai agent': 'refact',

  'mini-swe-agent': 'mini-swe-agent',
  'live-swe-agent': 'live-swe-agent',
  'agentless-1.5': 'agentless',
  'moatless tools': 'moatless-tools',
  'lingxi-v1.5': 'lingxi',
  'lingxi v1.5': 'lingxi',
  'joycode': 'joycode',

  'claude code': 'claude-code',
  'codex': 'codex-cli',
  'grok build': 'grok-build',
  'antigravity cli': 'antigravity',
  // Terminal-Bench 的 GitHub Copilot 是 Copilot 编码 agent（与我们的 IDE 插件同产品族）
  'github copilot': 'github-copilot',
  'openhands': 'openhands',
  'swe-agent': 'swe-agent',
  'amazon q developer agent': 'amazon-q',
  'lingma agent': 'lingma',
  'qodo command': 'qodo',
  'warp': 'warp-agent',
  'augment agent v1': 'augment',
  'augment agent v0': 'augment',
  'blackbox ai agent': 'blackbox',
  'agentscope': 'agentscope',
  'trae': 'trae',
};

const SOURCES = {
  'terminal-bench': {
    id: 'terminal-bench',
    name: 'Terminal-Bench 4.1',
    url: 'https://www.tbench.ai/leaderboard',
    metric: 'resolution rate',
  },
  'swe-bench': {
    id: 'swe-bench',
    name: 'SWE-bench Verified',
    url: 'https://www.swebench.com/',
    metric: '% resolved',
  },
  'aider-polyglot': {
    id: 'aider-polyglot',
    name: 'Aider polyglot (225 exercises)',
    url: 'https://aider.chat/docs/leaderboards/',
    metric: '% correct',
  },
};

const UA = 'AgentRankBot/0.1 (+https://agentnews.dev; contact: maintainers@agentnews.dev)';

async function get(url, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 75_000);
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/html,application/json' },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

const decode = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x[0-9a-f]+;|&#\d+;/gi, '');

/** 取一段 HTML 里所有 <td> 的纯文本 */
function cells(rowHtml) {
  const out = [];
  const re = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  let hit = re.exec(rowHtml);
  while (hit) {
    const txt = decode(hit[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    out.push(txt);
    hit = re.exec(rowHtml);
  }
  return out;
}

function pct(text) {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(text);
  return m ? Number(m[1]) / 100 : null;
}
function ci(text) {
  const m = /±\s*(\d+(?:\.\d+)?)\s*%/.exec(text);
  return m ? Number(m[1]) / 100 : null;
}
function isoDate(text) {
  const m = /(\w{3}) (\d{1,2}), (\d{4})/.exec(text);
  if (!m) return text || null;
  const months = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
  return `${m[3]}-${months[m[1]] ?? '01'}-${String(m[2]).padStart(2, '0')}`;
}

/** Terminal-Bench：tds = [rank, model, agent, resolution, date, tokens, cost] */
function parseTerminalBench(html) {
  const rows = [];
  for (const chunk of html.split(/<tr\b/i).slice(1)) {
    const tds = cells(chunk);
    if (tds.length < 4) continue;
    const value = pct(tds[3] ?? '');
    if (value == null) continue;
    rows.push({
      source: 'terminal-bench',
      label: tds[2],
      model: tds[1],
      value,
      ci: ci(tds[3] ?? ''),
      date: isoDate(tds[4] ?? ''),
      extra: tds[5] ? { tokens: tds[5], cost: tds[6] } : undefined,
    });
  }
  return rows;
}

/** SWE-bench：内嵌 <script id="leaderboard-data"> 的 JSON（按 board 分组，取 Verified） */
function parseSweBench(html) {
  const m = /<script[^>]*id="leaderboard-data"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return [];
  let boards;
  try {
    boards = JSON.parse(m[1].trim());
  } catch {
    return [];
  }
  const rows = [];
  for (const board of Array.isArray(boards) ? boards : []) {
    if (!/verified/i.test(board?.name ?? '')) continue;
    for (const r of board.results ?? []) {
      const value = typeof r.resolved === 'number' ? r.resolved / 100 : null;
      if (value == null || !r.agent) continue;
      rows.push({
        source: 'swe-bench',
        label: String(r.agent),
        model: String(r.model ?? r.name ?? ''),
        value,
        ci: null,
        date: typeof r.date === 'string' ? r.date : null,
      });
    }
  }
  return rows;
}

/** Aider polyglot：tds = [展开, model, % correct, cost, command, ...] */
function parseAider(html) {
  const rows = [];
  for (const chunk of html.split(/<tr\b/i).slice(1)) {
    const tds = cells(chunk);
    if (tds.length < 3) continue;
    const hit = /^(\d+(?:\.\d+)?)%$/.exec(tds[2] ?? '');
    if (!hit) continue;
    rows.push({
      source: 'aider-polyglot',
      label: 'aider',
      model: tds[1],
      value: Number(hit[1]) / 100,
      ci: null,
      date: null,
    });
  }
  return rows;
}

const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

function bestPerAgent(rows) {
  const bySourceAgent = new Map();
  for (const r of rows) {
    if (!r.label || r.value == null) continue;
    const key = `${r.source}::${norm(r.label)}`;
    const cur = bySourceAgent.get(key);
    if (!cur) {
      bySourceAgent.set(key, { ...r, entries: 1, best: r });
    } else {
      cur.entries += 1;
      if (r.value > cur.best.value) cur.best = r;
    }
  }
  return [...bySourceAgent.values()];
}

async function main() {
  const started = new Date().toISOString();
  console.log('[external] 采集公开评测…');

  const [tbHtml, sbHtml, aiderHtml] = await Promise.all([
    get(SOURCES['terminal-bench'].url),
    get(SOURCES['swe-bench'].url),
    get(SOURCES['aider-polyglot'].url),
  ]);
  const tb = parseTerminalBench(tbHtml);
  const sb = parseSweBench(sbHtml);
  const ai = parseAider(aiderHtml);
  console.log(`[external] terminal-bench ${tb.length} 行 · swe-bench ${sb.length} 行 · aider ${ai.length} 行`);

  const groups = bestPerAgent([...tb, ...sb, ...ai]);
  const agents = {};
  const unmatched = {};
  const candidates = [];
  for (const g of groups) {
    const best = g.best;
    const slug = ALIASES[norm(best.label)];
    if (!slug) {
      const k = `${g.source}:${best.label}`;
      unmatched[k] = (unmatched[k] ?? 0) + g.entries;
      candidates.push({
        source: g.source,
        label: best.label,
        model: best.model,
        value: best.value,
        ci: best.ci,
        date: best.date,
        entries: g.entries,
      });
      continue;
    }
    if (!agents[slug]) agents[slug] = [];
    const list = agents[slug];
    const cur = list.find((x) => x.source === g.source);
    const rec = {
      source: g.source,
      label: best.label,
      model: best.model,
      value: best.value,
      ci: best.ci,
      date: best.date,
      entries: g.entries,
      url: SOURCES[g.source].url,
    };
    if (!cur) list.push(rec);
    else if (rec.value > cur.value) Object.assign(cur, rec, { entries: cur.entries + rec.entries });
    else cur.entries += rec.entries;
  }
  for (const list of Object.values(agents)) list.sort((a, b) => b.value - a.value);

  const out = {
    fetched_at: started.slice(0, 10),
    sources: Object.values(SOURCES),
    agents,
    unmatched,
    candidates,
  };

  await mkdir(OUT_DIR, { recursive: true });
  const tmp = `${OUT}.tmp`;
  await writeFile(tmp, `${JSON.stringify(out, null, 2)}\n`);
  await rename(tmp, OUT);

  const mapped = Object.keys(agents).length;
  console.log(`[external] 映射 ${mapped} 个 agent（${Object.values(agents).reduce((n, v) => n + v.length, 0)} 条来源记录）`);
  console.log(`[external] → ${OUT}`);
  if (Object.keys(unmatched).length) {
    console.log(`[external] 未映射 ${Object.keys(unmatched).length} 个名称（写入 unmatched，可人工加别名）`);
  }
}

main().catch((e) => {
  console.error('[external] 采集失败（保留旧文件）：', e instanceof Error ? e.message : e);
  process.exit(1);
});