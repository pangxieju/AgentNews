/**
 * 把 agents.yaml 里「尚未出现在最新评分文件」的条目补成 L3 行（无分、无排名）。
 * 只改最新一个 score 文件，不碰原始指标 / 快照 / 历史。
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCORE_VERSION, type ScoreRow } from '@agentnews/core';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCORES = join(ROOT, 'data', 'scores');
const YAML = join(ROOT, 'agents.yaml');

type AgentLite = {
  slug: string;
  name: string;
  form: ScoreRow['form'];
  oss_bucket: ScoreRow['oss_bucket'];
};

const files = (await readdir(SCORES)).filter((f) => f.endsWith('.json')).sort();
const latest = files.at(-1);
if (!latest) {
  console.error('data/scores 为空');
  process.exit(1);
}
const path = join(SCORES, latest);
const file = JSON.parse(await readFile(path, 'utf8')) as { date: string; version: string; rows: ScoreRow[] };
const agents = parse(await readFile(YAML, 'utf8')) as AgentLite[];

const blank = (a: AgentLite): ScoreRow => ({
  slug: a.slug,
  name: a.name,
  form: a.form,
  oss_bucket: a.oss_bucket,
  score: null,
  rank_in_form: null,
  delta_1d: null,
  delta_7d: null,
  delta_30d: null,
  growth_7d_pct: null,
  growth_30d_pct: null,
  growth_pct: null,
  growth_window: null,
  score_basis: [],
  metrics: {
    stars: null,
    forks: null,
    contributors: null,
    installs: null,
    activity: null,
    last_release: null,
    version: null,
    version_at: null,
    version_source: null,
    release_tag: null,
    release_notes: null,
    release_url: null,
  },
  age_days: null,
  first_listed: null,
  data_level: 'L3',
  flags: ['no_data'],
  score_version: SCORE_VERSION,
});

const have = new Set(file.rows.map((r) => r.slug));
let added = 0;
for (const a of agents) {
  if (have.has(a.slug)) continue;
  file.rows.push(blank(a));
  have.add(a.slug);
  added++;
  console.log(`  + ${a.slug} (L3)`);
}
if (added) await writeFile(path, `${JSON.stringify(file, null, 2)}\n`);
console.log(`[merge] ${latest}: +${added} 行，共 ${file.rows.length} 行`);
