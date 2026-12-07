#!/usr/bin/env node
/**
 * 由「外部评测未命中名称」生成待收录候选清单（供人工过目后批量入库）。
 *
 * 输入：data/external/latest.json 的 candidates[]（Terminal-Bench / SWE-bench / Aider 的未映射 agent）
 * 增值：GitHub 仓库（star/license/homepage）+ npm 周下载 + 建议 slug/form/开闭源 + 置信度
 * 输出：data/external/candidates.json、docs/CANDIDATES.md
 *
 * 不做：不自动改 agents.yaml（避免把同名无关仓库写进目录）；确认后另行批量入库。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IN = join(ROOT, 'data', 'external', 'latest.json');
const OUT = join(ROOT, 'data', 'external', 'candidates.json');
const MD = join(ROOT, 'docs', 'CANDIDATES.md');

for (const f of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(join(ROOT, f));
  } catch {
    // 无 env 文件
  }
}
const TOKEN = process.env.GITHUB_TOKEN?.trim();
const GH = {
  accept: 'application/vnd.github+json',
  'user-agent': 'AgentRankCandidates/0.1',
  ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
};

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : fallback;
};
const LIMIT = Number(arg('limit', '40'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OSI = new Set([
  'mit', 'apache-2.0', 'gpl-2.0', 'gpl-3.0', 'lgpl-2.1', 'lgpl-3.0', 'agpl-3.0',
  'bsd-2-clause', 'bsd-3-clause', 'mpl-2.0', 'isc', 'unlicense', '0bsd', 'epl-2.0', 'cc0-1.0',
]);

const norm = (s) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bv?\d+(\.\d+)*\b/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const slugOf = (s) =>
  norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const STOP = new Set(['agent', 'agents', 'code', 'tool', 'tools', 'ai', 'app', 'the', 'and', 'for', 'with', 'based', 'using']);
const tokens = (s) => norm(s).split(' ').filter((t) => t.length > 2 && !STOP.has(t));

function guessForm(name) {
  const n = norm(name);
  if (/\bcli\b|terminal|shell|command/.test(n)) return 'cli';
  if (/ide|plugin|extension|vscode|jetbrains/.test(n)) return 'ide-plugin';
  if (/browser|web|gui/.test(n)) return 'browser';
  if (/desktop|computer|os |osworld/.test(n)) return 'desktop';
  if (/framework|sdk|library|toolkit/.test(n)) return 'framework';
  if (/platform|cloud|service/.test(n)) return 'platform';
  if (/agent|autonomous|assistant/.test(n)) return 'autonomous';
  return null;
}

async function ghSearch(name) {
  const q = encodeURIComponent(`${norm(name)} in:name`);
  const url = `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=6`;
  const res = await fetch(url, { headers: GH });
  if (!res.ok) return { repo: null, error: res.status };
  const j = await res.json();
  const base = tokens(name);
  let best = null;
  let bestScore = 0;
  let bestSim = 0;
  for (const it of j.items ?? []) {
    const repoToks = new Set(it.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    const hit = base.filter((t) => repoToks.has(t)).length;
    const sim = base.length ? hit / base.length : 0;
    const score = sim * 100 + Math.log10(1 + (it.stargazers_count ?? 0));
    if (score > bestScore) {
      bestScore = score;
      bestSim = sim;
      best = it;
    }
  }
  if (!best) return { repo: null };
  return {
    repo: {
      full_name: best.full_name,
      url: best.html_url,
      stars: best.stargazers_count,
      forks: best.forks_count,
      license: best.license?.spdx_id ?? null,
      homepage: best.homepage || null,
      language: best.language ?? null,
      created_at: (best.created_at ?? '').slice(0, 10),
      pushed_at: (best.pushed_at ?? '').slice(0, 10),
      description: (best.description ?? '').slice(0, 160),
    },
    similarity: bestSim,
    score: bestScore,
  };
}

async function npmSearch(name) {
  const q = slugOf(name);
  if (!q) return null;
  try {
    const res = await fetch(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=5`, {
      headers: { 'user-agent': 'AgentRankCandidates/0.1' },
    });
    if (!res.ok) return null;
    const j = await res.json();
    const pkgs = (j.objects ?? []).map((o) => o.package).filter(Boolean);
    const exact = pkgs.find((p) => p.name === q) ?? pkgs.find((p) => p.name.includes(q));
    if (!exact) return null;
    const dl = await fetch(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(exact.name)}`, {
      headers: { 'user-agent': 'AgentRankCandidates/0.1' },
    }).then((r) => (r.ok ? r.json() : {}));
    return { name: exact.name, version: exact.version ?? null, weekly: dl.downloads ?? null, link: exact.links?.npm ?? null };
  } catch {
    return null;
  }
}

function confidence(repo, sim, stars) {
  const s = stars ?? 0;
  // 高置信：名称词级匹配 + 量级合理（排除 prometheus / harness / tools 这类同名巨型仓库）
  if (repo && sim >= 0.7 && s >= 30 && s <= 20000) return 'high';
  if (repo && sim >= 0.45) return 'medium';
  return 'low';
}

async function main() {
  const ext = JSON.parse(await readFile(IN, 'utf8'));
  const rows = ext.candidates ?? [];
  if (!rows.length) {
    console.log('[candidates] 没有未映射条目，跳过');
    return;
  }

  // 按名称聚合（跨来源）
  const byName = new Map();
  for (const r of rows) {
    const key = norm(r.label) || r.label;
    const cur = byName.get(key);
    if (!cur) {
      byName.set(key, {
        key,
        name: r.label,
        sources: new Set([r.source]),
        entries: r.entries ?? 1,
        best: r,
      });
    } else {
      cur.sources.add(r.source);
      cur.entries += r.entries ?? 1;
      if (r.value > cur.best.value) cur.best = r;
    }
  }

  const list = [...byName.values()]
    .sort((a, b) => b.sources.size - a.sources.size || b.entries - a.entries || b.best.value - a.best.value)
    .slice(0, LIMIT);

  console.log(`[candidates] ${byName.size} 个未映射名称，取前 ${list.length} 个做渠道核查…`);
  let i = 0;
  for (const c of list) {
    i++;
    const gh = await ghSearch(c.name);
    const npm = await npmSearch(c.name);
    c.repo = gh.repo ?? null;
    c.npm = npm;
    c.slug = slugOf(c.name);
    c.form_guess = guessForm(c.name);
    c.oss_guess = c.repo?.license
      ? OSI.has(c.repo.license.toLowerCase())
        ? 'open'
        : 'closed'
      : null;
    c.confidence = confidence(c.repo, gh.similarity ?? 0, c.repo?.stars);
    c.sources = [...c.sources];
    if (i % 5 === 0) console.log(`  ${i}/${list.length}`);
    await sleep(TOKEN ? 2100 : 6500); // 搜索 API：认证 30/min，未认证更严
  }

  const out = { generated_at: new Date().toISOString().slice(0, 10), count: list.length, candidates: list };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(out, null, 2)}\n`);

  const high = list.filter((c) => c.confidence === 'high');
  const md = [];
  md.push('# 待收录候选（由外部评测反推）');
  md.push('');
  md.push(`> 生成于 ${out.generated_at} · 共 ${list.length} 个未映射名称 · 高置信 ${high.length} 个`);
  md.push('> 数据来源：Terminal-Bench 4.1 / SWE-bench Verified / Aider polyglot 的未命中条目。');
  md.push('> **本清单只做建议。** 已人工核验并入库 6 个（mini-SWE-agent / live-SWE-agent / Agentless / Moatless Tools / Lingxi / JoyCode）。');
  md.push('> 剩余条目的 GitHub 仓库为自动匹配，**渠道需人工核验**，勿直接粘贴入 `agents.yaml`。');
  md.push('');
  md.push('| # | 名称 | 来源×条数 | 最佳外部分数 | 模型 / 日期 | GitHub | ★ | License | npm 周下载 | 建议 slug | 形态 | 置信 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  list.forEach((c, idx) => {
    const best = `${(c.best.value * 100).toFixed(1)}%`;
    const src = `${c.sources.join('+')} ×${c.entries}`;
    const model = `${c.best.model ?? ''}${c.best.date ? ` / ${c.best.date}` : ''}`;
    const repo = c.repo ? `[${c.repo.full_name}](${c.repo.url})` : '—';
    const stars = c.repo?.stars ?? '—';
    const lic = c.repo?.license ?? '—';
    const npm = c.npm?.weekly ?? '—';
    md.push(
      `| ${idx + 1} | ${c.name} | ${src} | ${best} | ${model} | ${repo} | ${stars} | ${lic} | ${npm} | \`${c.slug}\` | ${c.form_guess ?? '?'} | ${c.confidence} |`,
    );
  });
  md.push('');
  md.push('## 高匹配候选（渠道仍需人工核验，勿直接入库）');
  md.push('');
  if (!high.length) md.push('_无_');
  else {
    md.push('```yaml');
    md.push('# 仅候选参考，粘贴前逐个核验 repo 是否同一实体');
    for (const c of high) {
      md.push(`- slug: ${c.slug}`);
      md.push(`  name: ${c.name}`);
      md.push(`  form: ${c.form_guess ?? 'cli'}   # 待核`);
      md.push(`  oss_bucket: ${c.oss_guess ?? 'open'}`);
      md.push(`  license_id: ${c.repo?.license ?? 'unknown'}`);
      if (c.repo?.homepage) md.push(`  homepage: ${c.repo.homepage}`);
      md.push(`  sources:`);
      md.push(`    - { kind: github, identifier: ${c.repo.full_name}, is_primary: true }`);
      md.push('');
    }
    md.push('```');
  }
  await mkdir(dirname(MD), { recursive: true });
  await writeFile(MD, `${md.join('\n')}\n`);

  console.log(`[candidates] 高置信 ${high.length} / ${list.length}`);
  console.log(`[candidates] → ${OUT}`);
  console.log(`[candidates] → ${MD}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});