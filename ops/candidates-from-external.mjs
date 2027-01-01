#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { arg, loadEnv, ROOT, sleep, writeJson } from './lib/common.mjs';

const IN = join(ROOT, 'data', 'external', 'latest.json'), OUT = join(ROOT, 'data', 'external', 'candidates.json'), MD = join(ROOT, 'docs', 'CANDIDATES.md');
loadEnv();
const TOKEN = process.env.GITHUB_TOKEN?.trim();
const GH = { accept: 'application/vnd.github+json', 'user-agent': 'AgentRankCandidates/0.1', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) };
const LIMIT = Number(arg('limit', '40'));
const OSI = new Set(['mit', 'apache-2.0', 'gpl-2.0', 'gpl-3.0', 'lgpl-2.1', 'lgpl-3.0', 'agpl-3.0', 'bsd-2-clause', 'bsd-3-clause', 'mpl-2.0', 'isc', 'unlicense', '0bsd', 'epl-2.0', 'cc0-1.0']);
const norm = (s) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\bv?\d+(\.\d+)*\b/g, ' ').replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').replace(/\s+/g, ' ').trim();
const slugOf = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const STOP = new Set(['agent', 'agents', 'code', 'tool', 'tools', 'ai', 'app', 'the', 'and', 'for', 'with', 'based', 'using']);
const tokens = (s) => norm(s).split(' ').filter((t) => t.length > 2 && !STOP.has(t));
function guessForm(name) {
  const n = norm(name);
  if (/\bcli\b|terminal|shell|command/.test(n)) return 'cli';
  if (/ide|plugin|extension|vscode|jetbrains/.test(n)) return 'ide-plugin';
  if (/browser|web|gui/.test(n)) return 'browser';
  if (/desktop|computer|os |osworld/.test(n)) return 'desktop';
  if (/framework|sdk|library|toolkit/.test(n)) return 'framework';
  return /platform|cloud|service/.test(n) ? 'platform' : /agent|autonomous|assistant/.test(n) ? 'autonomous' : null;
}
const getJson = async (url, headers) => { const res = await fetch(url, { headers }); return res.ok ? res.json() : null; };
async function ghSearch(name) {
  const j = await getJson(`https://api.github.com/search/repositories?q=${encodeURIComponent(`${norm(name)} in:name`)}&sort=stars&order=desc&per_page=6`, GH);
  if (!j) return { repo: null };
  const base = tokens(name);
  let best = null, bestScore = 0, bestSim = 0;
  for (const it of j.items ?? []) {
    const repoToks = new Set(it.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    const sim = base.length ? base.filter((t) => repoToks.has(t)).length / base.length : 0;
    const score = sim * 100 + Math.log10(1 + (it.stargazers_count ?? 0));
    if (score > bestScore) { bestScore = score; bestSim = sim; best = it; }
  }
  if (!best) return { repo: null };
  return {
    repo: {
      full_name: best.full_name, url: best.html_url, stars: best.stargazers_count, forks: best.forks_count,
      license: best.license?.spdx_id ?? null, homepage: best.homepage || null, language: best.language ?? null,
      created_at: (best.created_at ?? '').slice(0, 10), pushed_at: (best.pushed_at ?? '').slice(0, 10), description: (best.description ?? '').slice(0, 160),
    },
    similarity: bestSim, score: bestScore,
  };
}
async function npmSearch(name) {
  const q = slugOf(name);
  if (!q) return null;
  try {
    const j = await getJson(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=5`, { 'user-agent': 'AgentRankCandidates/0.1' });
    if (!j) return null;
    const pkgs = (j.objects ?? []).map((o) => o.package).filter(Boolean);
    const exact = pkgs.find((p) => p.name === q) ?? pkgs.find((p) => p.name.includes(q));
    if (!exact) return null;
    const dl = await getJson(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(exact.name)}`, { 'user-agent': 'AgentRankCandidates/0.1' });
    return { name: exact.name, version: exact.version ?? null, weekly: dl?.downloads ?? null, link: exact.links?.npm ?? null };
  } catch { return null; }
}
const confidence = (repo, sim, stars) => { const s = stars ?? 0; return repo && sim >= 0.7 && s >= 30 && s <= 20000 ? 'high' : repo && sim >= 0.45 ? 'medium' : 'low'; };
async function main() {
  const ext = JSON.parse(await readFile(IN, 'utf8')), rows = ext.candidates ?? [];
  if (!rows.length) { console.log('[candidates] 没有未映射条目，跳过'); return; }
  const byName = new Map();
  for (const r of rows) {
    const key = norm(r.label) || r.label, cur = byName.get(key);
    if (!cur) byName.set(key, { key, name: r.label, sources: new Set([r.source]), entries: r.entries ?? 1, best: r });
    else { cur.sources.add(r.source); cur.entries += r.entries ?? 1; if (r.value > cur.best.value) cur.best = r; }
  }
  const list = [...byName.values()].sort((a, b) => b.sources.size - a.sources.size || b.entries - a.entries || b.best.value - a.best.value).slice(0, LIMIT);
  console.log(`[candidates] ${byName.size} 个未映射名称，取前 ${list.length} 个做渠道核查…`);
  let i = 0;
  for (const c of list) {
    i++;
    const gh = await ghSearch(c.name);
    c.repo = gh.repo ?? null; c.npm = await npmSearch(c.name); c.slug = slugOf(c.name); c.form_guess = guessForm(c.name);
    c.oss_guess = c.repo?.license ? (OSI.has(c.repo.license.toLowerCase()) ? 'open' : 'closed') : null;
    c.confidence = confidence(c.repo, gh.similarity ?? 0, c.repo?.stars);
    c.sources = [...c.sources];
    if (i % 5 === 0) console.log(`  ${i}/${list.length}`);
    await sleep(TOKEN ? 2100 : 6500);
  }
  const out = { generated_at: new Date().toISOString().slice(0, 10), count: list.length, candidates: list };
  await writeJson(OUT, out);
  const high = list.filter((c) => c.confidence === 'high');
  const md = [
    '# 待收录候选（由外部评测反推）', '',
    `> 生成于 ${out.generated_at} · 共 ${list.length} 个未映射名称 · 高置信 ${high.length} 个`,
    '> 数据来源：Terminal-Bench 4.1 / SWE-bench Verified / Aider polyglot 的未命中条目。',
    '> **本清单只做建议。** 已人工核验并入库 6 个（mini-SWE-agent / live-SWE-agent / Agentless / Moatless Tools / Lingxi / JoyCode）。',
    '> 剩余条目的 GitHub 仓库为自动匹配，**渠道需人工核验**，勿直接粘贴入 `agents.yaml`。', '',
    '| # | 名称 | 来源×条数 | 最佳外部分数 | 模型 / 日期 | GitHub | ★ | License | npm 周下载 | 建议 slug | 形态 | 置信 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...list.map((c, idx) => {
      const best = `${(c.best.value * 100).toFixed(1)}%`, src = `${c.sources.join('+')} ×${c.entries}`;
      const model = `${c.best.model ?? ''}${c.best.date ? ` / ${c.best.date}` : ''}`, repo = c.repo ? `[${c.repo.full_name}](${c.repo.url})` : '—';
      return `| ${idx + 1} | ${c.name} | ${src} | ${best} | ${model} | ${repo} | ${c.repo?.stars ?? '—'} | ${c.repo?.license ?? '—'} | ${c.npm?.weekly ?? '—'} | \`${c.slug}\` | ${c.form_guess ?? '?'} | ${c.confidence} |`;
    }),
    '', '## 高匹配候选（渠道仍需人工核验，勿直接入库）', '',
  ];
  if (!high.length) md.push('_无_');
  else {
    md.push('```yaml', '# 仅候选参考，粘贴前逐个核验 repo 是否同一实体');
    for (const c of high) {
      md.push(`- slug: ${c.slug}`, `  name: ${c.name}`, `  form: ${c.form_guess ?? 'cli'}   # 待核`, `  oss_bucket: ${c.oss_guess ?? 'open'}`, `  license_id: ${c.repo?.license ?? 'unknown'}`);
      if (c.repo?.homepage) md.push(`  homepage: ${c.repo.homepage}`);
      md.push('  sources:', `    - { kind: github, identifier: ${c.repo.full_name}, is_primary: true }`, '');
    }
    md.push('```');
  }
  await mkdir(dirname(MD), { recursive: true });
  await writeFile(MD, `${md.join('\n')}\n`);
  console.log(`[candidates] 高置信 ${high.length} / ${list.length}`);
  console.log(`[candidates] → ${OUT}\n[candidates] → ${MD}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
