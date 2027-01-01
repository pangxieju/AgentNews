import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { buildReferenceFromValues, dataLevel, EXCLUDED_SLUG_SET, rankWithTies, SCORE_VERSION, type ScoreMetricKey, type ScoreReference, type ScoreRow, scoreFromValues } from '@agentnews/core';
import { bucketOf, cli, DATA_DIR, errMsg, finite, fromReference, readJson, toReference, writeJson } from './lib.js';

const SCORES_DIR = join(DATA_DIR, 'scores'), ARCHIVE_DIR = join(DATA_DIR, 'archive');
type ScoreFile = { date: string; version: string; rows: ScoreRow[] };
function valuesOf(row: ScoreRow): Partial<Record<ScoreMetricKey, number | null>> {
  const m = row.metrics ?? ({} as ScoreRow['metrics']);
  return { stars: finite(m.stars), forks: finite(m.forks), contributors: finite(m.contributors), installs: finite(m.installs), activity: finite(m.activity), star_growth_30d: null };
}
function basisOf(row: ScoreRow): string[] {
  const m = row.metrics ?? ({} as ScoreRow['metrics']);
  return [finite(m.stars) != null && 'stars', finite(m.forks) != null && 'forks', finite(m.contributors) != null && 'contributors', finite(m.installs) != null && 'installs', finite(m.activity) != null && 'activity'].filter((x): x is string => !!x);
}
async function main(): Promise<void> {
  const files = (await readdir(SCORES_DIR)).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) return console.log('[rescore] data/scores 为空，跳过');
  const parsed: ScoreFile[] = [];
  for (const f of files) parsed.push(await readJson<ScoreFile>(join(SCORES_DIR, f)));
  const latest = parsed[parsed.length - 1]!, refPath = join(DATA_DIR, 'reference', `${SCORE_VERSION}.json`), refGroups: Record<string, ScoreReference> = {};
  let hasStoredRef = false;
  const stored = await readJson<{ version: string; groups: Record<string, Record<string, number[]>> }>(refPath).catch(() => null);
  if (stored?.version === SCORE_VERSION && stored.groups) {
    hasStoredRef = true;
    for (const [k, group] of Object.entries(stored.groups)) refGroups[k] = toReference(group);
    console.log(`[rescore] 复用已冻结参考分布 ${Object.keys(refGroups).length} 组（data/reference/${SCORE_VERSION}.json）`);
  }
  const groupRows = (rows: ScoreRow[]) => {
    const map = new Map<string, ScoreRow[]>();
    for (const r of rows) { if (r.score == null) continue; const k = `${r.form}:${bucketOf(r)}`, list = map.get(k); if (list) list.push(r); else map.set(k, [r]); }
    return map;
  };
  if (!hasStoredRef) {
    const latestByKey = groupRows(latest.rows);
    for (const [k, rows] of latestByKey) refGroups[k] = buildReferenceFromValues(rows.map(valuesOf));
    console.log(`[rescore] 建立参考分布 ${Object.keys(refGroups).length} 组（来自 ${latest.date} 的 ${[...latestByKey.values()].reduce((n, r) => n + r.length, 0)} 个有分条目）`);
  }
  const drift: number[] = [], prevScoreOf = new Map<string, number>(), rescoredByDate = new Map<string, ScoreRow[]>();
  for (const file of parsed) {
    const rows = file.rows, eligibleByKey = groupRows(rows);
    for (const [k, group] of eligibleByKey) { const ref = refGroups[k] ?? buildReferenceFromValues(group.map(valuesOf)); for (const r of group) r.score = scoreFromValues(valuesOf(r), ref); }
    for (const group of eligibleByKey.values()) {
      const rankable = group.filter((r) => !EXCLUDED_SLUG_SET.has(r.slug));
      for (const [slug, rank] of rankWithTies(rankable.map((r) => ({ slug: r.slug, score: r.score })))) { const row = group.find((r) => r.slug === slug); if (row) row.rank_in_form = rank; }
    }
    for (const r of rows) {
      const g30 = r.growth_30d_pct ?? null, g7 = r.growth_7d_pct ?? null;
      r.growth_pct = g30 != null ? g30 : g7; r.growth_window = g30 != null ? '30d' : g7 != null ? '7d' : null;
      r.score_basis = basisOf(r);
      if (EXCLUDED_SLUG_SET.has(r.slug)) r.rank_in_form = null;
      const m = r.metrics ?? ({} as ScoreRow['metrics']);
      r.data_level = dataLevel(finite(m.stars), finite(m.installs)); r.score_version = SCORE_VERSION;
    }
    for (const r of rows) { if (r.score == null) continue; const prev = prevScoreOf.get(r.slug); if (prev != null) drift.push(Math.abs(r.score - prev)); }
    prevScoreOf.clear();
    for (const r of rows) if (r.score != null) prevScoreOf.set(r.slug, r.score);
    rescoredByDate.set(file.date, rows);
    await writeJson(join(SCORES_DIR, `${file.date}.json`), { date: file.date, version: SCORE_VERSION, rows });
    console.log(`[rescore] ${file.date}: ${eligibleByKey.size} 组 · ${rows.filter((r) => r.score != null).length} 个有分条目`);
  }
  try {
    for (const f of (await readdir(ARCHIVE_DIR)).filter((f) => f.endsWith('.json')).sort()) {
      const a = await readJson<{ period: string; label: string; end: string; version: string; rows: ScoreRow[] }>(join(ARCHIVE_DIR, f)), rows = rescoredByDate.get(a.end);
      if (!rows) continue;
      await writeJson(join(ARCHIVE_DIR, f), { period: a.period, label: a.label, end: a.end, version: SCORE_VERSION, rows });
      console.log(`[rescore] 归档 ${f} → ${a.end} 的分数`);
    }
  } catch (e) { console.warn(`[rescore] 归档同步跳过：${errMsg(e)}`); }
  if (!hasStoredRef) {
    const refOut: Record<string, Record<string, number[]>> = {};
    for (const [k, ref] of Object.entries(refGroups)) refOut[k] = fromReference(ref);
    await writeJson(refPath, { version: SCORE_VERSION, generated_at: latest.date, groups: refOut });
    console.log(`[rescore] 冻结参考分布 → data/reference/${SCORE_VERSION}.json`);
  }
  const stat = (arr: number[]): string => {
    if (!arr.length) return 'n/a';
    const sorted = [...arr].sort((a, b) => a - b);
    return `median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(2)} / p90 ${sorted[Math.floor(sorted.length * 0.9)]!.toFixed(2)} / max ${sorted[sorted.length - 1]!.toFixed(1)}`;
  };
  console.log('\n[rescore] 分数日漂移（|Δ|，越小越稳）');
  console.log(`  重算后: ${stat(drift)}`);
  console.log('  （对照：旧口径 median 1.00 / p90 10.90 / max 33.10）');
}
cli(main);
