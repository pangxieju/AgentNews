import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SCORE_VERSION, type ScoreRow } from '@agentnews/core';
import { parse } from 'yaml';
import { DATA_DIR, ROOT, readJson, writeJson } from './lib.js';

const SCORES = join(DATA_DIR, 'scores');
type AgentLite = { slug: string; name: string; form: ScoreRow['form']; oss_bucket: ScoreRow['oss_bucket'] };
const files = (await readdir(SCORES)).filter((f) => f.endsWith('.json')).sort(), latest = files.at(-1);
if (!latest) { console.error('data/scores 为空'); process.exit(1); }
const path = join(SCORES, latest), file = await readJson<{ date: string; version: string; rows: ScoreRow[] }>(path);
const agents = parse(await readFile(join(ROOT, 'agents.yaml'), 'utf8')) as AgentLite[];
const blank = (a: AgentLite): ScoreRow => ({
  slug: a.slug, name: a.name, form: a.form, oss_bucket: a.oss_bucket, score: null, rank_in_form: null, delta_1d: null, delta_7d: null, delta_30d: null,
  growth_7d_pct: null, growth_30d_pct: null, growth_pct: null, growth_window: null, score_basis: [],
  metrics: { stars: null, forks: null, contributors: null, installs: null, activity: null, last_release: null, version: null, version_at: null, version_source: null, release_tag: null, release_notes: null, release_url: null },
  age_days: null, first_listed: null, data_level: 'L3', flags: ['no_data'], score_version: SCORE_VERSION,
});
const have = new Set(file.rows.map((r) => r.slug));
let added = 0;
for (const a of agents) { if (have.has(a.slug)) continue; file.rows.push(blank(a)); have.add(a.slug); added++; console.log(`  + ${a.slug} (L3)`); }
if (added) await writeJson(path, file);
console.log(`[merge] ${latest}: +${added} 行，共 ${file.rows.length} 行`);
