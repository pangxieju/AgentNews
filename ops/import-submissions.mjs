#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beijingDate, loadEnv, ROOT, writeJson } from './lib/common.mjs';

const REPO = 'pangxieju/AgentNews', LABEL = 'candidate', CAND_DIR = join(ROOT, 'data', 'candidates');
const DRY = process.argv.includes('--dry-run');
loadEnv();
const TOKEN = process.env.GITHUB_TOKEN ?? '';
const HEADERS = { 'User-Agent': 'agentnews-submissions', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) };
function loadListed() {
  const raw = existsSync(join(ROOT, 'agents.yaml')) ? readFileSync(join(ROOT, 'agents.yaml'), 'utf8') : '';
  return raw.split(/(?=^- slug:)/m).slice(1).map((b) => ({
    slug: (/^- slug: (.+)$/m.exec(b)?.[1] ?? '').toLowerCase(), name: (/^ {2}name: (.+)$/m.exec(b)?.[1] ?? '').toLowerCase(),
    homepage: (/^ {2}homepage: (.+)$/m.exec(b)?.[1] ?? '').toLowerCase(), repo: Array.from(b.matchAll(/identifier: ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g), (m) => m[1].toLowerCase()).join(' '),
  }));
}
function loadPastSubmissions() {
  if (!existsSync(CAND_DIR)) return [];
  const out = [];
  for (const f of readdirSync(CAND_DIR)) {
    if (!f.endsWith('.submissions.json')) continue;
    try {
      for (const it of JSON.parse(readFileSync(join(CAND_DIR, f), 'utf8')).items ?? []) out.push({ name: (it.name ?? '').toLowerCase(), repo: (it.repo ?? '').toLowerCase(), homepage: (it.homepage ?? '').toLowerCase() });
    } catch {}
  }
  return out;
}
function section(body, heading) {
  const m = new RegExp(`###\\s*${heading}[^\\n]*\\n+([\\s\\S]*?)(?=\\n###\\s|$)`, 'i').exec(body);
  return m ? m[1].trim().split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean).join(' ') : '';
}
function parseIssue(it) {
  const body = it.body ?? '';
  return {
    issue: it.number, url: it.html_url, created_at: it.created_at,
    name: section(body, '产品/工具名称') || it.title.replace(/^\[?收录\]?[：:\s]*/i, '').trim(),
    homepage: section(body, '官网 / 落地页 URL') || (/https?:\/\/[^\s)]+/.exec(body)?.[0] ?? ''),
    repo: section(body, 'GitHub 仓库') || '', form: section(body, '形态'), oss: section(body, '开源 / 闭源'), why: section(body, '为什么值得收录'),
  };
}
async function main() {
  const listed = loadListed(), past = loadPastSubmissions();
  const url = `https://api.github.com/repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=100`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) { console.error(`GitHub API ${res.status}（${res.statusText}）：`); console.error(await res.text()); process.exit(1); }
  const issues = await res.json();
  if (!Array.isArray(issues)) { console.error('意外响应：', JSON.stringify(issues).slice(0, 300)); process.exit(1); }
  const lower = (s) => s.toLowerCase().trim(), key = (r) => [lower(r.name), lower(r.repo), lower(r.homepage)].filter(Boolean).join('|');
  const known = new Set([...listed.map((r) => key(r)), ...listed.map((r) => lower(r.slug)), ...past.map((r) => key(r))]);
  const fresh = [];
  for (const it of issues) {
    const parsed = parseIssue(it);
    if (!parsed.name && !parsed.homepage && !parsed.repo) continue;
    if (known.has(key(parsed)) || known.has(lower(parsed.name))) continue;
    fresh.push(parsed);
  }
  const date = beijingDate(), items = fresh.map((f) => ({ ...f, status: 'pending' }));
  if (items.length === 0) { console.log(`没有新的收录申请（共 ${issues.length} 个 open issue，全部已在清单/名单里）`); return; }
  if (DRY) {
    console.log(`[dry-run] 将写入 ${date}.submissions.json：${items.length} 条`);
    for (const it of items) console.log(`  #${it.issue} ${it.name}${it.repo ? ` (${it.repo})` : ''}`);
    return;
  }
  const file = join(CAND_DIR, `${date}.submissions.json`), md = join(CAND_DIR, `${date}.submissions.md`);
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { date, items: [] };
  const merged = [...(prev.items ?? []), ...items];
  await writeJson(file, { date, source: `issues?labels=${LABEL}`, count: merged.length, items: merged });
  const mdBody = [
    `# 收录申请 ${date}`, '',
    `> 来源：GitHub issue（label=\`${LABEL}\`）。人工按 PRD §4 审核后写进 watchlist.yaml，并关闭对应 issue。本轮新增 ${items.length} 条。`, '',
    '| issue | 名称 | 形态 | 开源/闭源 | repo / homepage | 为什么值得收录 |', '|---|---|---|---|---|---|',
    ...items.map((it) => {
      const link = it.repo ? `[\`${it.repo}\`](https://github.com/${it.repo.replace(/^https?:\/\/github\.com\//, '')})` : '', site = it.homepage ? `[官网](${it.homepage})` : '';
      return `| [#${it.issue}](${it.url}) | ${it.name} | ${it.form || '—'} | ${it.oss || '—'} | ${[link, site].filter(Boolean).join(' · ') || '—'} | ${(it.why || '').slice(0, 80) || '—'} |`;
    }),
  ];
  writeFileSync(md, `${mdBody.join('\n')}\n`);
  console.log(`写入 ${date}.submissions.json/.md：新增 ${items.length} 条`);
  for (const it of items) console.log(`  #${it.issue} ${it.name}${it.repo ? ` (${it.repo})` : ''}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
